import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CloudOff, Download, FileSpreadsheet, Plus, RefreshCw, Save, Search, Upload } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import ConfirmModal from '@/components/ui/ConfirmModal';
import Modal from '@/components/ui/Modal';
import { currentMonth, shiftMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import { getErrorMessage } from '@/lib/errors';
import { formatNumber } from '@/lib/format';
import { useAuth } from '@/hooks/useAuth';
import api from '@/services/api';
import { kardexBodegaService } from '@/services/bodegaApi';
import type { KardexDraftRow, KardexImportResult } from '@/types';

const HOJAS = ['DISPOSITIVOS MEDICOS', 'INSUMOS', 'REACTIVOS', 'MEDICAMENTO'] as const;
type Hoja = (typeof HOJAS)[number];

const MESES_ES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

function labelPeriod(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${MESES_ES[m - 1]} ${y}`;
}

/** Genera los últimos 12 meses + el mes actual para el selector. */
function recentMonths(): { value: string; label: string }[] {
  const cur = currentMonth();
  const opts = [];
  for (let i = 0; i < 12; i++) {
    const ym = shiftMonth(cur, -i);
    opts.push({ value: ym, label: labelPeriod(ym) });
  }
  return opts;
}

// ── Fila editable ─────────────────────────────────────────────────────────────

function RowEditor({
  row,
  onChange,
  readonly = false,
}: {
  row: KardexDraftRow;
  onChange: (updated: Partial<KardexDraftRow>) => void;
  readonly?: boolean;
}) {
  const saldoFinal = (row.saldo_anterior || 0) + (row.total_entradas || 0) - (row.total_salidas || 0);

  const numCell = (value: number) =>
    readonly ? (
      <span className="block w-20 text-right text-sm tabular-nums text-slate-700">{value === 0 ? '0' : formatNumber(value)}</span>
    ) : null;

  const numInput = (
    field: 'saldo_anterior' | 'total_entradas' | 'total_salidas',
    value: number,
  ) =>
    readonly ? numCell(value) : (
      <input
        type="number"
        min="0"
        step="1"
        value={value === 0 ? '' : value}
        placeholder="0"
        onChange={(e) => onChange({ [field]: parseFloat(e.target.value) || 0 })}
        className="w-20 rounded border border-slate-200 px-1.5 py-0.5 text-right text-sm tabular-nums focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500"
      />
    );

  return (
    <tr className="border-b border-slate-100 hover:bg-slate-50/50">
      <td className="max-w-[200px] truncate py-1.5 pl-3 pr-2 text-sm text-slate-800" title={row.nombre}>
        {row.nombre}
      </td>
      <td className="px-2 py-1.5 text-xs text-slate-500">{row.lote}</td>
      <td className="px-2 py-1.5 text-xs text-slate-500">
        {row.vencimiento ? row.vencimiento.slice(0, 7) : '—'}
      </td>
      <td className="px-2 py-1.5">{numInput('saldo_anterior', row.saldo_anterior)}</td>
      <td className="px-2 py-1.5">{numInput('total_entradas', row.total_entradas)}</td>
      <td className="px-2 py-1.5">{numInput('total_salidas', row.total_salidas)}</td>
      <td
        className={clsx(
          'px-3 py-1.5 text-right text-sm font-medium tabular-nums',
          saldoFinal < 0 ? 'text-danger-600' : 'text-slate-700',
        )}
      >
        {formatNumber(saldoFinal)}
      </td>
    </tr>
  );
}

// ── Mapeo hoja ↔ product_type (igual que kardex_draft_service.py) ────────────

const TIPO_A_HOJA: Record<string, Hoja> = {
  reactivo: 'REACTIVOS',
  reactivo_auxiliar: 'REACTIVOS',
  control: 'REACTIVOS',
  calibrador: 'REACTIVOS',
  diluyente: 'REACTIVOS',
  solucion_lavado: 'REACTIVOS',
  insumo: 'INSUMOS',
};

function hojaDeProducto(pt: string | null | undefined, genericName: string | null | undefined): Hoja {
  const gn = genericName?.toUpperCase();
  if (gn && (HOJAS as readonly string[]).includes(gn)) return gn as Hoja;
  return TIPO_A_HOJA[pt ?? ''] ?? 'INSUMOS';
}

// ── Modal para agregar producto ─────────────────────────────────────────────

interface SimpleLot { id: number; lot_number: string; expiry_date: string | null; current_quantity: number }
interface SimpleProduct { id: number; name: string; product_type: string | null; generic_name: string | null; invima_registry: string | null }

function AddProductModal({
  open,
  targetTab,
  existingKeys,
  onAdd,
  onClose,
}: {
  open: boolean;
  targetTab: Hoja;
  existingKeys: Set<string>;
  onAdd: (rows: KardexDraftRow[]) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'catalog' | 'manual'>('catalog');
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<SimpleProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<SimpleProduct | null>(null);
  const [lots, setLots] = useState<SimpleLot[]>([]);
  const [lotsLoading, setLotsLoading] = useState(false);
  const [selectedLots, setSelectedLots] = useState<number[]>([]);
  const [addWithoutLot, setAddWithoutLot] = useState(false);
  // Manual entry fields
  const [manualName, setManualName] = useState('');
  const [manualLot, setManualLot] = useState('');
  const [manualSaldo, setManualSaldo] = useState('');
  const [manualVenc, setManualVenc] = useState('');
  const [manualInvima, setManualInvima] = useState('');
  const [manualFabricante, setManualFabricante] = useState('');
  const [manualProveedor, setManualProveedor] = useState('');
  const [manualEntradas, setManualEntradas] = useState('');
  const [manualSalidas, setManualSalidas] = useState('');

  const doSearch = async () => {
    if (search.trim().length < 2) return;
    setLoading(true);
    try {
      const res = await api.get<{ data: SimpleProduct[] }>('/products/', { params: { search: search.trim(), per_page: 20 } });
      setProducts(res.data.data ?? []);
    } catch { setProducts([]); }
    setLoading(false);
  };

  const selectProduct = async (p: SimpleProduct) => {
    setSelectedProduct(p);
    setSelectedLots([]);
    setAddWithoutLot(false);
    setLotsLoading(true);
    try {
      const res = await api.get<SimpleLot[]>('/lots/', { params: { product_id: p.id, include_expired: false } });
      const available = res.data.filter((l) => l.current_quantity > 0 && !existingKeys.has(`${p.name}__${l.lot_number}`));
      setLots(available);
    } catch { setLots([]); }
    setLotsLoading(false);
  };

  const toggleLot = (id: number) =>
    setSelectedLots((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const handleAdd = () => {
    if (!selectedProduct) return;
    const newRows: KardexDraftRow[] = [];

    if (addWithoutLot || (lots.length === 0 && selectedLots.length === 0)) {
      newRows.push({
        hoja: targetTab,
        nombre: selectedProduct.name,
        lote: 'S/L',
        vencimiento: null,
        invima: selectedProduct.invima_registry ?? '',
        fabricante: '',
        proveedor: '',
        saldo_anterior: 0,
        total_entradas: 0,
        total_salidas: 0,
        dias_entradas: {},
        dias_salidas: {},
      });
    } else {
      for (const lotId of selectedLots) {
        const lot = lots.find((l) => l.id === lotId);
        if (!lot) continue;
        newRows.push({
          hoja: targetTab,
          nombre: selectedProduct.name,
          lote: lot.lot_number,
          vencimiento: lot.expiry_date,
          invima: selectedProduct.invima_registry ?? '',
          fabricante: '',
          proveedor: '',
          saldo_anterior: lot.current_quantity,
          total_entradas: 0,
          total_salidas: 0,
          dias_entradas: {},
          dias_salidas: {},
        });
      }
    }

    if (newRows.length > 0) onAdd(newRows);
    setSearch('');
    setProducts([]);
    setSelectedProduct(null);
    setLots([]);
    setSelectedLots([]);
    setAddWithoutLot(false);
    onClose();
  };

  const handleAddManual = () => {
    const name = manualName.trim();
    if (!name) return;
    const row: KardexDraftRow = {
      hoja: targetTab,
      nombre: name,
      lote: manualLot.trim() || 'S/L',
      vencimiento: manualVenc || null,
      invima: manualInvima.trim(),
      fabricante: manualFabricante.trim(),
      proveedor: manualProveedor.trim(),
      saldo_anterior: parseFloat(manualSaldo) || 0,
      total_entradas: parseFloat(manualEntradas) || 0,
      total_salidas: parseFloat(manualSalidas) || 0,
      dias_entradas: {},
      dias_salidas: {},
    };
    onAdd([row]);
    setManualName('');
    setManualLot('');
    setManualSaldo('');
    setManualVenc('');
    setManualInvima('');
    setManualFabricante('');
    setManualProveedor('');
    setManualEntradas('');
    setManualSalidas('');
    onClose();
  };

  const reset = () => {
    setMode('catalog');
    setSearch('');
    setProducts([]);
    setSelectedProduct(null);
    setLots([]);
    setSelectedLots([]);
    setAddWithoutLot(false);
    setManualName('');
    setManualLot('');
    setManualSaldo('');
    setManualVenc('');
    setManualInvima('');
    setManualFabricante('');
    setManualProveedor('');
    setManualEntradas('');
    setManualSalidas('');
  };

  return (
    <Modal
      open={open}
      onClose={() => { reset(); onClose(); }}
      title={`Agregar producto a ${targetTab}`}
      description={mode === 'catalog' ? 'Busca un producto del catálogo y selecciona los lotes.' : 'Escribe los datos del producto manualmente.'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={() => { reset(); onClose(); }}>
            Cancelar
          </button>
          {mode === 'catalog' ? (
            <button
              type="button"
              className="btn-primary"
              disabled={!selectedProduct || (!addWithoutLot && selectedLots.length === 0 && lots.length > 0)}
              onClick={handleAdd}
            >
              Agregar
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={!manualName.trim()}
              onClick={handleAddManual}
            >
              Agregar fila
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {/* Toggle modo */}
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode('catalog')}
            className={clsx('flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              mode === 'catalog' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700')}
          >
            Desde catálogo
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={clsx('flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              mode === 'manual' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700')}
          >
            Entrada manual
          </button>
        </div>

        {/* Entrada manual */}
        {mode === 'manual' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Nombre del producto <span className="text-danger-500">*</span></label>
              <input className="input" value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Ej: Alcohol antiséptico 70%" autoFocus />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">N.° de lote</label>
              <input className="input" value={manualLot} onChange={(e) => setManualLot(e.target.value)} placeholder="S/L si no aplica" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Vencimiento</label>
              <input className="input" type="date" value={manualVenc} onChange={(e) => setManualVenc(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Reg. INVIMA</label>
              <input className="input" value={manualInvima} onChange={(e) => setManualInvima(e.target.value)} placeholder="2024M-0000000" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Fabricante</label>
              <input className="input" value={manualFabricante} onChange={(e) => setManualFabricante(e.target.value)} placeholder="Nombre del fabricante" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Proveedor</label>
              <input className="input" value={manualProveedor} onChange={(e) => setManualProveedor(e.target.value)} placeholder="Nombre del proveedor" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Saldo anterior</label>
              <input className="input text-right tabular-nums" inputMode="decimal" value={manualSaldo} onChange={(e) => setManualSaldo(e.target.value)} placeholder="0" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Total entradas</label>
              <input className="input text-right tabular-nums" inputMode="decimal" value={manualEntradas} onChange={(e) => setManualEntradas(e.target.value)} placeholder="0" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Total salidas</label>
              <input className="input text-right tabular-nums" inputMode="decimal" value={manualSalidas} onChange={(e) => setManualSalidas(e.target.value)} placeholder="0" />
            </div>
          </div>
        )}

        {/* Buscador desde catálogo */}
        {mode === 'catalog' && (
          <>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && doSearch()}
                  placeholder="Nombre del producto..."
                  className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500"
                />
              </div>
              <button type="button" className="btn-secondary" onClick={doSearch} disabled={loading}>
                {loading ? 'Buscando...' : 'Buscar'}
              </button>
            </div>

            {/* Lista de productos */}
            {!selectedProduct && products.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200">
                {products.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectProduct(p)}
                    className="flex w-full items-center gap-2 border-b border-slate-100 px-3 py-2 text-left text-sm hover:bg-slate-50 last:border-0"
                  >
                    <span className="font-medium text-slate-900">{p.name}</span>
                    <span className="ml-auto rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">
                      {hojaDeProducto(p.product_type, p.generic_name)}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Producto seleccionado → elegir lotes */}
            {selectedProduct && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900">{selectedProduct.name}</span>
                  <button type="button" className="text-xs text-accent-600 hover:underline" onClick={() => { setSelectedProduct(null); setLots([]); }}>
                    Cambiar
                  </button>
                </div>

                {lotsLoading ? (
                  <p className="text-sm text-slate-500">Cargando lotes...</p>
                ) : lots.length === 0 ? (
                  <div className="space-y-2">
                    <p className="text-sm text-slate-500">Este producto no tiene lotes disponibles (o ya todos están en el Kardex).</p>
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" checked={addWithoutLot} onChange={(e) => setAddWithoutLot(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500" />
                      Agregar sin lote (S/L)
                    </label>
                  </div>
                ) : (
                  <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-3">
                    {lots.map((l) => (
                      <label key={l.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={selectedLots.includes(l.id)}
                          onChange={() => toggleLot(l.id)}
                          className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                        />
                        <span className="text-sm text-slate-900">Lote {l.lot_number}</span>
                        <span className="text-xs text-slate-500">
                          Venc. {l.expiry_date ? l.expiry_date.slice(0, 7) : 'N/A'} — Stock: {formatNumber(l.current_quantity)}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// ── Resultado de importación ──────────────────────────────────────────────────

function ImportResult({ result }: { result: KardexImportResult }) {
  const s = result.summary;
  if (!s) return null;
  const isPreview = !result.ok && result.error ? false : 'lotes_a_crear' in s;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm space-y-2">
      <p className="font-medium text-slate-800">
        {result.ok ? '✓ Importación correcta' : 'Vista previa'} — {result.periodo}
      </p>
      <div className="flex flex-wrap gap-3">
        {isPreview ? (
          <>
            <Badge tone="neutral">{s.total} filas</Badge>
            <Badge tone="success">{(s as any).lotes_a_crear} a crear</Badge>
            <Badge tone="info">{(s as any).lotes_a_actualizar} a actualizar</Badge>
            {!!(s as any).productos_nuevos && (
              <Badge tone="warning">{(s as any).productos_nuevos} productos nuevos</Badge>
            )}
          </>
        ) : (
          <>
            {!!(s as any).productos_creados && (
              <Badge tone="warning">{(s as any).productos_creados} productos creados</Badge>
            )}
            <Badge tone="success">{s.lotes_creados} lotes nuevos</Badge>
            <Badge tone="info">{s.lotes_actualizados} actualizados</Badge>
            <Badge tone="success">{s.movimientos_creados} movimientos</Badge>
            {!!s.movimientos_borrados && (
              <Badge tone="warning">{s.movimientos_borrados} movimientos borrados (replace)</Badge>
            )}
          </>
        )}
        {!!s.errors && <Badge tone="danger">{s.errors} omitidos</Badge>}
      </div>
      {!!result.errores?.length && (
        <ul className="mt-1 space-y-0.5 text-xs text-danger-700">
          {result.errores.slice(0, 5).map((e, i) => (
            <li key={i}>• [{e.hoja}] {e.nombre} ({e.lote}): {e.error}</li>
          ))}
          {result.errores.length > 5 && <li>…y {result.errores.length - 5} más</li>}
        </ul>
      )}
    </div>
  );
}

// ── Página principal ──────────────────────────────────────────────────────────

export default function KardexBodegaPage() {
  const { user } = useAuth();
  const readonly = user?.role === 'visor_bodega';
  const qc = useQueryClient();
  const months = recentMonths();
  const [period, setPeriod] = useState(months[1].value); // mes anterior por defecto
  const [activeTab, setActiveTab] = useState<Hoja>('DISPOSITIVOS MEDICOS');
  const [localRows, setLocalRows] = useState<KardexDraftRow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [importResult, setImportResult] = useState<KardexImportResult | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importReplace, setImportReplace] = useState(false);
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingExcelFile, setPendingExcelFile] = useState<File | null>(null);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [excelReplace, setExcelReplace] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);

  // Upload Excel — vista previa
  const uploadPreviewMutation = useMutation({
    mutationFn: (file: File) => kardexBodegaService.uploadExcel(file, period, false, false).then((r) => r.data),
    onSuccess: (data) => {
      setImportResult(data);
      setShowExcelModal(true);
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Error al leer el Excel')),
  });

  // Upload Excel — confirmación
  const uploadConfirmMutation = useMutation({
    mutationFn: (file: File) => kardexBodegaService.uploadExcel(file, period, true, excelReplace).then((r) => r.data),
    onSuccess: (data) => {
      setImportResult(data);
      setShowExcelModal(false);
      if (data.ok) {
        toast.success(`Kardex ${period} importado desde Excel`);
        setPendingExcelFile(null);
        qc.invalidateQueries({ queryKey: ['lots'] });
        qc.invalidateQueries({ queryKey: ['inventory'] });
        qc.invalidateQueries({ queryKey: ['kardex-bodega-draft', period] });
      } else {
        toast.error(data.error || 'Error al importar');
      }
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Error al importar desde Excel')),
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setPendingExcelFile(file);
      uploadPreviewMutation.mutate(file);
    }
    e.target.value = '';
  };

  // Cargar borrador al cambiar período
  const draftQ = useQuery({
    queryKey: ['kardex-bodega-draft', period],
    queryFn: () => kardexBodegaService.getDraft(period).then((r) => r.data),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (draftQ.data) {
      setLocalRows(draftQ.data.rows);
      setDirty(false);
      setImportResult(null);
    }
  }, [draftQ.data]);

  // Auto-save al cambiar filas
  const saveMutation = useMutation({
    mutationFn: () => kardexBodegaService.saveDraft(period, localRows).then((r) => r.data),
    onSuccess: () => {
      setDirty(false);
      qc.invalidateQueries({ queryKey: ['kardex-bodega-draft', period] });
    },
    onError: (e) => toast.error(getErrorMessage(e, 'No se pudo guardar el borrador')),
  });

  const triggerAutoSave = useCallback(() => {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => saveMutation.mutate(), 1500);
  }, [saveMutation]);

  const handleRowChange = (hoja: Hoja, idx: number, updated: Partial<KardexDraftRow>) => {
    setLocalRows((prev) => {
      const all = [...prev];
      const hojaRows = all.filter((r) => r.hoja === hoja);
      const globalIdx = all.indexOf(hojaRows[idx]);
      if (globalIdx >= 0) all[globalIdx] = { ...all[globalIdx], ...updated };
      return all;
    });
    setDirty(true);
    triggerAutoSave();
  };

  const existingKeys = useMemo(
    () => new Set(localRows.map((r) => `${r.nombre}__${r.lote}`)),
    [localRows],
  );

  const handleAddRows = (newRows: KardexDraftRow[]) => {
    setLocalRows((prev) => [...prev, ...newRows]);
    setDirty(true);
    triggerAutoSave();
    toast.success(`${newRows.length} fila(s) agregada(s)`);
  };

  const handleManualSave = () => {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    saveMutation.mutate();
  };

  // Vista previa
  const previewMutation = useMutation({
    mutationFn: async () => {
      await kardexBodegaService.saveDraft(period, localRows);
      return kardexBodegaService.preview(period, importReplace).then((r) => r.data);
    },
    onSuccess: (data) => {
      setDirty(false);
      setImportResult(data);
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Error en vista previa')),
  });

  // Importar
  const importMutation = useMutation({
    mutationFn: () =>
      kardexBodegaService.importDraft(period, importReplace).then((r) => r.data),
    onSuccess: (data) => {
      setImportResult(data);
      setShowImportModal(false);
      if (data.ok) {
        toast.success(`Kardex ${period} importado correctamente`);
        qc.invalidateQueries({ queryKey: ['lots'] });
        qc.invalidateQueries({ queryKey: ['inventory'] });
        qc.invalidateQueries({ queryKey: ['kardex-bodega-draft', period] });
      } else {
        toast.error(data.error || 'Error al importar');
      }
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Error al importar')),
  });

  const rows = localRows.filter((r) => r.hoja === activeTab);
  const isImported = draftQ.data?.status === 'importado';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Kardex de bodega"
        description="Registro mensual de entradas y salidas por lote. Auto-guardado activo."
      />

      {/* Controles superiores */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-slate-700">Período</label>
          <select
            value={period}
            onChange={(e) => { setPeriod(e.target.value); setActiveTab('DISPOSITIVOS MEDICOS'); }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm shadow-sm focus:border-accent-500 focus:outline-none focus:ring-1 focus:ring-accent-500"
          >
            {months.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
        </div>

        {isImported && <Badge tone="success">Importado</Badge>}
        {!isImported && draftQ.data?.updated_at && (
          <span className="text-xs text-slate-500">
            Guardado {new Date(draftQ.data.updated_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
        {draftQ.data?.synced_count_at && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-200">
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
            </svg>
            Actualizado desde {draftQ.data.synced_count_name ? `«${draftQ.data.synced_count_name}»` : 'conteo físico'} · {new Date(draftQ.data.synced_count_at).toLocaleDateString('es-CO', { day: '2-digit', month: 'short' })} {new Date(draftQ.data.synced_count_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
        {saveMutation.isPending && (
          <span className="flex items-center gap-1 text-xs text-slate-400">
            <Save className="h-3 w-3 animate-pulse" /> Guardando…
          </span>
        )}
        {dirty && !saveMutation.isPending && (
          <span className="flex items-center gap-1 text-xs text-amber-600">
            <CloudOff className="h-3 w-3" /> Sin guardar
          </span>
        )}

        <div className="ml-auto flex flex-wrap gap-2">
          {/* Guardar manual — solo para quien puede editar */}
          {!readonly && (
            <button
              type="button"
              className="btn-secondary"
              disabled={!dirty || saveMutation.isPending}
              onClick={handleManualSave}
              title="Guardar cambios ahora"
            >
              <Save className={clsx('h-4 w-4', saveMutation.isPending && 'animate-pulse')} />
              Guardar
            </button>
          )}

          {/* Exportar a Excel — disponible para todos */}
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              kardexBodegaService.exportExcel(period)
                .then(() => toast.success('Excel descargado'))
                .catch((e) => toast.error(getErrorMessage(e, 'No se pudo exportar')));
            }}
            title="Descargar este Kardex como Excel"
          >
            <Download className="h-4 w-4" />
            Exportar Excel
          </button>

          {/* Botones de escritura — solo para quien puede editar */}
          {!readonly && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={handleFileChange}
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={uploadPreviewMutation.isPending}
                onClick={() => fileInputRef.current?.click()}
                title="Cargar el Kardex mensual de Jair (AD-LAB-FOK-01)"
              >
                <FileSpreadsheet className={clsx('h-4 w-4', uploadPreviewMutation.isPending && 'animate-pulse')} />
                {uploadPreviewMutation.isPending ? 'Leyendo Excel…' : 'Subir Kardex'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={previewMutation.isPending}
                onClick={() => previewMutation.mutate()}
              >
                <RefreshCw className={clsx('h-4 w-4', previewMutation.isPending && 'animate-spin')} />
                Vista previa
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={isImported || importMutation.isPending}
                onClick={() => setShowImportModal(true)}
              >
                <Upload className="h-4 w-4" />
                Importar al inventario
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tabs por categoría + agregar */}
      <div className="flex flex-wrap items-center gap-2" role="tablist">
        {HOJAS.map((hoja) => {
          const count = localRows.filter((r) => r.hoja === hoja).length;
          return (
            <button
              key={hoja}
              type="button"
              role="tab"
              aria-selected={activeTab === hoja}
              onClick={() => setActiveTab(hoja)}
              className={clsx(
                'rounded-lg px-4 py-2 text-sm font-medium',
                activeTab === hoja
                  ? 'bg-brand-800 text-white'
                  : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50',
              )}
            >
              {hoja}
              {count > 0 && (
                <span className={clsx('ml-2 rounded-full px-1.5 py-0.5 text-xs', activeTab === hoja ? 'bg-white/20' : 'bg-slate-100 text-slate-500')}>
                  {count}
                </span>
              )}
            </button>
          );
        })}
        {!isImported && !readonly && (
          <button
            type="button"
            className="ml-2 inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:border-accent-400 hover:text-accent-700"
            onClick={() => setShowAddModal(true)}
          >
            <Plus className="h-4 w-4" /> Agregar producto
          </button>
        )}
      </div>

      {/* Tabla editable */}
      <div className="card relative overflow-x-auto p-0">
        {draftQ.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Cargando…</div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 p-10 text-center text-sm text-slate-500">
            <FileSpreadsheet className="h-10 w-10 text-slate-300" />
            <p>No hay productos en esta categoría para el período seleccionado.</p>
            <p className="text-xs">Si acabas de crear la base de datos, importa primero el stock inicial desde "Carga masiva".</p>
          </div>
        ) : (
          <table className="w-full text-left">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pl-3 pr-2">Nombre del insumo</th>
                <th className="px-2 py-2">Lote</th>
                <th className="px-2 py-2">Venc.</th>
                <th className="px-2 py-2 text-right">Saldo anterior</th>
                <th className="px-2 py-2 text-right">Entradas</th>
                <th className="px-2 py-2 text-right">Salidas</th>
                <th className="px-3 py-2 text-right">Saldo final</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <RowEditor
                  key={`${row.nombre}__${row.lote}__${idx}`}
                  row={row}
                  onChange={readonly ? () => {} : (upd) => handleRowChange(activeTab, idx, upd)}
                  readonly={readonly}
                />
              ))}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              <tr>
                <td colSpan={3} className="py-1.5 pl-3 pr-2">Totales ({rows.length} filas)</td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {formatNumber(rows.reduce((s, r) => s + (r.saldo_anterior || 0), 0))}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {formatNumber(rows.reduce((s, r) => s + (r.total_entradas || 0), 0))}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {formatNumber(rows.reduce((s, r) => s + (r.total_salidas || 0), 0))}
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {formatNumber(rows.reduce((s, r) => s + (r.saldo_anterior || 0) + (r.total_entradas || 0) - (r.total_salidas || 0), 0))}
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {/* Resultado de preview o importación */}
      {importResult && <ImportResult result={importResult} />}

      {/* Modal de confirmación — formulario manual */}
      {showImportModal && (
        <ConfirmModal
          open={showImportModal}
          title="Importar Kardex al inventario"
          onClose={() => setShowImportModal(false)}
          onConfirm={() => importMutation.mutate()}
          confirmLabel={importMutation.isPending ? 'Importando…' : 'Importar'}
          busy={importMutation.isPending}
          message={
            <div className="space-y-3 text-sm text-slate-700">
              <p>
                Se registrarán los movimientos del Kardex de{' '}
                <strong>{labelPeriod(period)}</strong> en el inventario.
                Este proceso no se puede deshacer fácilmente.
              </p>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={importReplace}
                  onChange={(e) => setImportReplace(e.target.checked)}
                  className="rounded border-slate-300 text-accent-600 focus:ring-accent-500"
                />
                <span>
                  <strong>Reemplazar</strong> — borra los movimientos KARDEX del mes y los crea de nuevo
                  <span className="ml-1 text-xs text-slate-500">(útil si ya importaste este mes antes)</span>
                </span>
              </label>
            </div>
          }
        />
      )}

      {/* Modal para agregar producto */}
      <AddProductModal
        open={showAddModal}
        targetTab={activeTab}
        existingKeys={existingKeys}
        onAdd={handleAddRows}
        onClose={() => setShowAddModal(false)}
      />

      {/* Modal de confirmación — Excel */}
      {showExcelModal && pendingExcelFile && (
        <ConfirmModal
          open={showExcelModal}
          title="Confirmar importación del Excel"
          onClose={() => setShowExcelModal(false)}
          onConfirm={() => uploadConfirmMutation.mutate(pendingExcelFile)}
          confirmLabel={uploadConfirmMutation.isPending ? 'Importando…' : 'Importar'}
          busy={uploadConfirmMutation.isPending}
          message={
            <div className="space-y-3 text-sm text-slate-700">
              <p>
                Archivo: <strong>{pendingExcelFile.name}</strong>
              </p>
              {importResult && <ImportResult result={importResult} />}
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={excelReplace}
                  onChange={(e) => setExcelReplace(e.target.checked)}
                  className="rounded border-slate-300 text-accent-600 focus:ring-accent-500"
                />
                <span>
                  <strong>Reemplazar</strong> — borra los datos del mes y los carga de nuevo
                  <span className="ml-1 text-xs text-slate-500">(si ya cargaste este mes antes)</span>
                </span>
              </label>
            </div>
          }
        />
      )}
    </div>
  );
}
