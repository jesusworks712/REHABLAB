import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CloudOff, FileSpreadsheet, RefreshCw, Save, Upload } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { currentMonth, shiftMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import { getErrorMessage } from '@/lib/errors';
import { formatNumber } from '@/lib/format';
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
}: {
  row: KardexDraftRow;
  onChange: (updated: Partial<KardexDraftRow>) => void;
}) {
  const saldoFinal = (row.saldo_anterior || 0) + (row.total_entradas || 0) - (row.total_salidas || 0);

  const numInput = (
    field: 'saldo_anterior' | 'total_entradas' | 'total_salidas',
    value: number,
  ) => (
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
          {/* Subir Excel de Jair (AD-LAB-FOK-01) */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={handleFileChange}
          />
          {/* Subir el Kardex consolidado mensual de Jair (AD-LAB-FOK-01) */}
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
        </div>
      </div>

      {/* Tabs por categoría */}
      <div className="flex flex-wrap gap-2" role="tablist">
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
                  onChange={(upd) => handleRowChange(activeTab, idx, upd)}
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
