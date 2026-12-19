import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, ClipboardCheck, Pencil, Printer, Save, Scale, Trash2, TriangleAlert, Wrench } from 'lucide-react';
import clsx from 'clsx';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import ConfirmModal from '@/components/ui/ConfirmModal';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { PageSkeleton } from '@/components/ui/Skeleton';
import StatCard from '@/components/ui/StatCard';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { parseDecimal } from '@/lib/forms';
import { formatCOP, formatDate, formatDateTime, formatNumber, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { physicalCountService } from '@/services/labApi';
import type { PhysicalCount, PhysicalCountItem, PhysicalCountItemInput } from '@/types';

import { COUNT_STATUS } from './PhysicalCountsPage';

type Draft = Record<number, { counted: string; notes: string }>;
type Filter = 'all' | 'pending' | 'diff';
type CategoryFilter = 'all' | 'reactivos' | 'insumos' | 'dispositivos' | 'medicamentos';

const SHEET_OPTIONS = [
  { value: 'REACTIVOS', label: 'Reactivos' },
  { value: 'INSUMOS', label: 'Insumos' },
  { value: 'DISPOSITIVOS MEDICOS', label: 'Dispositivos médicos' },
  { value: 'MEDICAMENTO', label: 'Medicamentos' },
] as const;

type Sheet = (typeof SHEET_OPTIONS)[number]['value'];

const HOJAS_VALIDAS = new Set(SHEET_OPTIONS.map((s) => s.value));

function getSheet(item: { product_type?: string | null; product_generic_name?: string | null }): Sheet | null {
  const gn = (item.product_generic_name ?? '').toUpperCase();
  if (HOJAS_VALIDAS.has(gn as Sheet)) return gn as Sheet;
  const TIPO_A_HOJA: Record<string, Sheet> = {
    reactivo: 'REACTIVOS', reactivo_auxiliar: 'REACTIVOS', control: 'REACTIVOS',
    calibrador: 'REACTIVOS', diluyente: 'REACTIVOS', solucion_lavado: 'REACTIVOS',
    insumo: 'INSUMOS',
  };
  return TIPO_A_HOJA[item.product_type ?? ''] ?? null;
}

const toDraft = (c: PhysicalCount): Draft =>
  Object.fromEntries(c.items.map((i) => [i.id, { counted: i.counted_quantity == null ? '' : String(i.counted_quantity), notes: i.notes ?? '' }]));

const signed = (v: number) => (v > 0 ? `+${formatNumber(v)}` : formatNumber(v));

const FILTER_LABELS: Record<Filter, string> = { all: 'Todos', pending: 'Sin contar', diff: 'Con diferencia' };

const CATEGORY_LABELS: Record<CategoryFilter, string> = {
  all: 'Todo',
  reactivos: 'Reactivos',
  insumos: 'Insumos',
  dispositivos: 'Dispositivos médicos',
  medicamentos: 'Medicamentos',
};

const PRODUCT_TYPE_CATEGORY: Record<string, CategoryFilter> = {
  reactivo: 'reactivos', reactivo_auxiliar: 'reactivos', control: 'reactivos',
  calibrador: 'reactivos', diluyente: 'reactivos', solucion_lavado: 'reactivos',
  insumo: 'insumos',
};

function getItemCategory(item: { product_type?: string | null; product_name?: string }): CategoryFilter {
  if (item.product_type) {
    const cat = PRODUCT_TYPE_CATEGORY[item.product_type];
    if (cat) return cat;
  }
  const name = (item.product_name ?? '').toLowerCase();
  if (name.includes('medicamento') || name.includes('fármaco')) return 'medicamentos';
  if (name.includes('dispositivo') || name.includes('jeringa') || name.includes('tubo') || name.includes('aguja')) return 'dispositivos';
  return 'insumos';
}

export default function PhysicalCountDetailPage() {
  const id = Number(useParams().id);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canCount = permissions.physicalCount(user?.role);
  const canAdjust = permissions.adjustCount(user?.role);
  const [draft, setDraft] = useState<Draft>({});
  const [filter, setFilter] = useState<Filter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDate, setEditDate] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [adjusting, setAdjusting] = useState<PhysicalCountItem | null>(null);
  const [reason, setReason] = useState('');

  const count = useQuery({ queryKey: ['physical-counts', id], queryFn: async () => (await physicalCountService.get(id)).data });
  const data = count.data;
  useEffect(() => {
    if (data) setDraft(toDraft(data));
  }, [data]);

  const editable = data?.status === 'en_proceso' && canCount;

  const dirty: PhysicalCountItemInput[] = useMemo(() => {
    if (!data) return [];
    return data.items.flatMap((i) => {
      const d = draft[i.id];
      if (!d) return [];
      const counted = parseDecimal(d.counted);
      const notes = d.notes.trim() || null;
      if (counted === i.counted_quantity && notes === (i.notes ?? null)) return [];
      return [{ id: i.id, counted_quantity: counted, notes }];
    });
  }, [data, draft]);
  const invalid = dirty.some((d) => d.counted_quantity != null && (Number.isNaN(d.counted_quantity) || d.counted_quantity < 0));

  const onSaved = (c: PhysicalCount, msg?: string) => {
    qc.setQueryData(['physical-counts', id], c);
    qc.invalidateQueries({ queryKey: ['physical-counts'], exact: false });
    if (msg) toast.success(msg);
  };
  const save = useMutation({
    mutationFn: () => physicalCountService.save(id, dirty),
    onSuccess: ({ data: c }) => onSaved(c, 'Cantidades guardadas'),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const finish = useMutation({
    mutationFn: async () => {
      if (dirty.length) await physicalCountService.save(id, dirty);
      return physicalCountService.finish(id);
    },
    onSuccess: ({ data: c }) => {
      setConfirmFinish(false);
      onSaved(c, 'Conteo finalizado');
      toast.success('Kardex de bodega actualizado con los saldos del conteo', { duration: 5000 });
    },
    onError: (e) => {
      setConfirmFinish(false);
      toast.error(getErrorMessage(e));
      count.refetch();
    },
  });
  const adjust = useMutation({
    mutationFn: ({ itemId, reason }: { itemId: number; reason: string }) => physicalCountService.adjust(itemId, reason),
    onSuccess: ({ data: c }) => {
      setAdjusting(null);
      onSaved(c, 'Ajuste aplicado al inventario');
      for (const key of [['lots'], ['products'], ['inventory'], ['alerts']]) qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const editMut = useMutation({
    mutationFn: (data: { performed_date?: string; notes?: string | null }) => physicalCountService.edit(id, data),
    onSuccess: ({ data: c }) => {
      onSaved(c, 'Conteo actualizado');
      setEditing(false);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const deleteMut = useMutation({
    mutationFn: () => physicalCountService.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['physical-counts'] });
      toast.success('Conteo eliminado');
      navigate('/inventario/conteos');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const assignCat = useMutation({
    mutationFn: ({ itemId, sheet }: { itemId: number; sheet: string }) =>
      physicalCountService.assignCategory(itemId, sheet),
    onSuccess: () => {
      count.refetch();
      toast.success('Categoría actualizada y Kardex de bodega sincronizado');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (count.isLoading || !data) return <PageSkeleton label="Cargando conteo…" />;

  const s = data.summary;
  const pct = s.items ? Math.round((s.counted / s.items) * 100) : 0;

  const liveDiff = (i: PhysicalCountItem): number | null => {
    if (!editable) return i.difference;
    const v = parseDecimal(draft[i.id]?.counted ?? '');
    return v == null || Number.isNaN(v) ? null : v - i.system_quantity;
  };
  const setField = (itemId: number, field: 'counted' | 'notes', value: string) =>
    setDraft((d) => ({ ...d, [itemId]: { ...d[itemId], [field]: value } }));

  const columns: Column<PhysicalCountItem>[] = [
    {
      key: 'product',
      header: 'Producto / lote',
      sortValue: (i) => i.product_name,
      render: (i) => (
        <div className="min-w-[14rem]">
          <p className="font-medium text-slate-900">{i.product_name}</p>
          <p className="text-xs text-slate-500">
            {i.product_code && <span className="font-mono">{i.product_code} · </span>}
            Lote <span className="font-mono">{i.lot_number ?? '—'}</span> · vence {formatDate(i.expiry_date)}
            {i.lot_status === 'vencido' && <span className="ml-1 font-medium text-danger-700">(vencido)</span>}
          </p>
        </div>
      ),
    },
    {
      key: 'system',
      header: 'Sistema',
      align: 'right',
      render: (i) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatNumber(i.system_quantity)} {i.unit ?? ''}
        </span>
      ),
    },
    {
      key: 'counted',
      header: 'Contado',
      align: 'right',
      render: (i) =>
        editable ? (
          <input
            className="input w-24 text-right tabular-nums"
            inputMode="decimal"
            aria-label={`Contado de ${i.product_name}, lote ${i.lot_number ?? ''}`}
            value={draft[i.id]?.counted ?? ''}
            onChange={(e) => setField(i.id, 'counted', e.target.value)}
            placeholder="—"
          />
        ) : (
          <span className="tabular-nums">{i.counted_quantity == null ? '—' : formatNumber(i.counted_quantity)}</span>
        ),
    },
    {
      key: 'diff',
      header: 'Diferencia',
      align: 'right',
      sortValue: (i) => liveDiff(i),
      render: (i) => {
        const d = liveDiff(i);
        if (d == null) return <span className="text-slate-400">—</span>;
        if (Math.abs(d) < 1e-9) return <span className="text-slate-500">0</span>;
        return (
          <div className="whitespace-nowrap text-right">
            <p className={d < 0 ? 'font-medium text-danger-700 tabular-nums' : 'font-medium text-warning-700 tabular-nums'}>{signed(d)}</p>
            <p className="text-xs text-slate-500 tabular-nums">{formatCOP(Math.round(d * i.unit_cost))}</p>
          </div>
        );
      },
    },
    {
      key: 'notes',
      header: 'Justificación',
      render: (i) => {
        const d = liveDiff(i);
        if (editable)
          return d != null && Math.abs(d) > 1e-9 ? (
            <input
              className="input min-w-[12rem]"
              aria-label={`Justificación de ${i.product_name}`}
              value={draft[i.id]?.notes ?? ''}
              onChange={(e) => setField(i.id, 'notes', e.target.value)}
              placeholder="¿Por qué no cuadra?"
            />
          ) : null;
        return <span className="text-sm text-slate-600">{i.notes ?? ''}</span>;
      },
    },
    {
      key: 'adjust',
      header: '',
      align: 'right',
      render: (i) => {
        if (data.status !== 'finalizado' || !i.difference) return null;
        if (i.adjustment_applied)
          return (
            <span className="whitespace-nowrap text-xs text-slate-500" title={i.adjusted_at ? formatDateTime(i.adjusted_at) : undefined}>
              <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-success-600" aria-hidden />
              Ajustado{i.adjusted_by ? ` · ${i.adjusted_by}` : ''}
            </span>
          );
        return canAdjust ? (
          <button
            type="button"
            className="btn-secondary px-2 py-1 text-xs print:hidden"
            onClick={() => {
              setReason(i.notes ?? '');
              setAdjusting(i);
            }}
          >
            <Wrench className="h-4 w-4" aria-hidden /> Ajustar
          </button>
        ) : (
          <span className="text-xs text-slate-500">Pendiente de ajuste</span>
        );
      },
    },
    {
      key: 'category',
      header: 'Categoría Kardex',
      hideOnMobile: true,
      render: (i) => {
        const current = getSheet(i);
        return (
          <select
            className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700 focus:border-accent focus:outline-none print:hidden"
            value={current ?? ''}
            aria-label={`Categoría de ${i.product_name}`}
            disabled={assignCat.isPending}
            onChange={(e) => {
              if (e.target.value) assignCat.mutate({ itemId: i.id, sheet: e.target.value });
            }}
          >
            <option value="">— Sin categoría —</option>
            {SHEET_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <Link to="/inventario/conteos" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900 print:hidden">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Conteos
      </Link>
      <PageHeader
        title={data.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={COUNT_STATUS[data.status].tone}>{COUNT_STATUS[data.status].label}</Badge>
            <span>
              Abrió {data.performed_by ?? '—'}
              {data.closed_at && ` · finalizó ${data.closed_by ?? '—'} el ${formatDateTime(data.closed_at)}`}
            </span>
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <button type="button" className="btn-secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden /> Imprimir acta
            </button>
            {editable && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => { setEditDate(data.performed_date); setEditNotes(data.notes ?? ''); setEditing(true); }}
                >
                  <Pencil className="h-4 w-4" aria-hidden /> Editar
                </button>
                <button type="button" className="btn-secondary text-danger-600 hover:bg-danger-50" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="h-4 w-4" aria-hidden /> Eliminar
                </button>
                <button type="button" className="btn-secondary" disabled={!dirty.length || invalid || save.isPending} onClick={() => save.mutate()}>
                  <Save className="h-4 w-4" aria-hidden /> Guardar{dirty.length ? ` (${dirty.length})` : ''}
                </button>
                <button type="button" className="btn-primary" disabled={invalid || finish.isPending} onClick={() => setConfirmFinish(true)}>
                  <ClipboardCheck className="h-4 w-4" aria-hidden /> Finalizar conteo
                </button>
              </>
            )}
          </div>
        }
      />
      {invalid && <p className="text-sm text-danger-700">Hay cantidades que no son números válidos o son negativas.</p>}

      {/* Barra de progreso */}
      {data.status === 'en_proceso' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 print:hidden">
          <div className="mb-1.5 flex items-baseline justify-between text-sm">
            <span className="font-medium text-slate-700">Progreso del conteo</span>
            <span className="tabular-nums text-slate-600">{s.counted} de {s.items} lotes · {pct}%</span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={clsx('h-full rounded-full transition-all', pct === 100 ? 'bg-success-500' : 'bg-accent')}
              style={{ width: `${pct}%` }}
            />
          </div>
          {s.pending > 0 && <p className="mt-1.5 text-xs text-slate-500">Faltan {s.pending} lotes por contar</p>}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Lotes contados" value={`${s.counted} de ${s.items}`} icon={ClipboardCheck} color="blue" detail={s.pending ? `${s.pending} sin contar` : 'Todos contados'} />
        <StatCard label="Con diferencia" value={s.with_difference} icon={Scale} color="slate" detail={s.with_difference ? `${s.adjusted} ajustados` : undefined} />
        <StatCard label="Faltante" value={formatCOP(s.value_missing)} icon={TriangleAlert} color="red" detail="Hay menos de lo que dice el sistema" />
        <StatCard label="Sobrante" value={formatCOP(s.value_surplus)} icon={TriangleAlert} color="amber" detail="Hay más de lo que dice el sistema" />
      </div>

      <DataTable
        data={data.items.filter((i) => {
          if (filter === 'pending' && i.counted_quantity != null) return false;
          if (filter === 'diff' && (i.difference == null || Math.abs(i.difference) <= 1e-9)) return false;
          if (categoryFilter !== 'all' && getItemCategory(i) !== categoryFilter) return false;
          return true;
        })}
        columns={columns}
        rowKey={(i) => i.id}
        pageSize={100}
        searchText={(i) => `${i.product_name} ${i.product_code ?? ''} ${i.lot_number ?? ''}`}
        searchPlaceholder="Buscar producto, código o lote"
        rowClassName={(i) => (i.counted_quantity == null && editable ? 'bg-warning-50/60' : undefined)}
        toolbar={
          <div className="flex flex-col gap-2 print:hidden">
            {/* Filtros de categoría */}
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(CATEGORY_LABELS) as CategoryFilter[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  className={clsx(
                    'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                    categoryFilter === c ? 'bg-brand text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                  )}
                  onClick={() => setCategoryFilter(c)}
                >
                  {CATEGORY_LABELS[c]}
                </button>
              ))}
            </div>
            {/* Filtros de estado */}
            <div className="flex gap-1.5">
              {(Object.keys(FILTER_LABELS) as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={clsx(
                    'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                    filter === f ? 'bg-accent text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                  )}
                  onClick={() => setFilter(f)}
                >
                  {FILTER_LABELS[f]}
                  {f === 'pending' && s.pending > 0 && <span className="ml-1 tabular-nums">({s.pending})</span>}
                  {f === 'diff' && s.with_difference > 0 && <span className="ml-1 tabular-nums">({s.with_difference})</span>}
                </button>
              ))}
            </div>
          </div>
        }
      />
      {data.notes && <p className="text-sm text-slate-600">Observaciones: {data.notes}</p>}

      <ConfirmModal
        open={confirmFinish}
        title="Finalizar conteo"
        message={
          <>
            Después de finalizar ya no se pueden cambiar las cantidades. Todos los lotes deben estar contados (si no hay unidades, anote 0)
            y cada diferencia justificada. El inventario no cambia hasta que coordinación aplique los ajustes.
          </>
        }
        confirmLabel="Finalizar"
        busy={finish.isPending}
        onConfirm={() => finish.mutate()}
        onClose={() => setConfirmFinish(false)}
      />
      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title="Editar conteo"
        description="Cambia la fecha o las observaciones del conteo. Los cambios quedan registrados en la auditoría."
        busy={editMut.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={editMut.isPending}
              onClick={() => editMut.mutate({ performed_date: editDate, notes: editNotes.trim() || null })}
            >
              Guardar cambios
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Fecha del conteo" type="date" required value={editDate} max={todayBogota()} onChange={setEditDate} />
          <FormField label="Observaciones" multiline rows={3} value={editNotes} onChange={setEditNotes} />
        </div>
      </Modal>
      <ConfirmModal
        open={confirmDelete}
        title="Eliminar conteo"
        message={`¿Eliminar «${data.name}»? Esta acción no se puede deshacer, pero queda registrada en la auditoría.`}
        confirmLabel="Eliminar"
        danger
        busy={deleteMut.isPending}
        onConfirm={() => deleteMut.mutate()}
        onClose={() => setConfirmDelete(false)}
      />
      <Modal
        open={!!adjusting}
        onClose={() => setAdjusting(null)}
        title="Aplicar ajuste al inventario"
        description={
          adjusting
            ? `${adjusting.product_name} · lote ${adjusting.lot_number ?? '—'}: ${signed(adjusting.difference ?? 0)} ${adjusting.unit ?? ''} (${formatCOP(adjusting.value_difference ?? 0)}). Se registra como ajuste ${
                (adjusting.difference ?? 0) > 0 ? 'positivo' : 'negativo'
              } con este motivo.`
            : undefined
        }
        busy={adjust.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setAdjusting(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={reason.trim().length < 5 || adjust.isPending}
              onClick={() => adjusting && adjust.mutate({ itemId: adjusting.id, reason: reason.trim() })}
            >
              Aplicar ajuste
            </button>
          </>
        }
      >
        <FormField label="Motivo" required multiline rows={3} value={reason} onChange={setReason} hint="Mínimo 5 caracteres" />
      </Modal>
    </div>
  );
}
