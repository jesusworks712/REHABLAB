import { useState } from 'react';
import clsx from 'clsx';
import { AlertTriangle, ArrowLeft, ClipboardPlus, ListChecks, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useParams } from 'react-router-dom';

import ExamDetailModal from '@/components/costing/ExamDetailModal';
import RecipeItemModal from '@/components/costing/RecipeItemModal';
import RegisterExamModal from '@/components/costing/RegisterExamModal';
import Badge from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import Modal from '@/components/ui/Modal';
import { useAuth } from '@/hooks/useAuth';
import { useExams } from '@/hooks/useCosting';
import { useProcedure, useProcedureCost, useRemoveRecipeItem } from '@/hooks/useProcedures';
import { getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDateTime, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import type { ExamLog, ProcedureDetail, RecipeItem } from '@/types';

type Tab = 'receta' | 'costeo' | 'historial';

const PRICE_SOURCE_HINT = {
  promedio: undefined,
  ultimo_lote: 'Sin stock: se usa el costo del último lote recibido',
  sin_precio: 'Nunca ha tenido lotes: sin precio',
} as const;

function RecipeTab({ procedure, canEdit }: { procedure: ProcedureDetail; canEdit: boolean }) {
  const [editing, setEditing] = useState<RecipeItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<RecipeItem | null>(null);
  const remove = useRemoveRecipeItem();
  const { items, direct_cost } = procedure.recipe;

  const columns: Column<RecipeItem>[] = [
    {
      key: 'product',
      header: 'Insumo',
      render: (i) => (
        <div>
          <Link to={`/productos/${i.product_id}`} className="font-medium text-slate-900 hover:text-primary-700 hover:underline">
            {i.product_name}
          </Link>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {!i.is_required && <Badge>Opcional</Badge>}
            {i.available_stock < i.quantity_per_test && (
              <Badge tone="danger" icon>
                Sin stock suficiente
              </Badge>
            )}
          </div>
        </div>
      ),
    },
    { key: 'qty', header: 'Cantidad por examen', align: 'right', render: (i) => <span className="tabular-nums">{formatNumber(i.quantity_per_test)}</span> },
    { key: 'unit', header: 'Unidad', render: (i) => i.unit_abbreviation ?? '—' },
    {
      key: 'cost',
      header: 'Costo unitario',
      align: 'right',
      render: (i) => (
        <span className={clsx('tabular-nums', i.price_source !== 'promedio' && 'text-warning-700')} title={PRICE_SOURCE_HINT[i.price_source]}>
          {i.price_source === 'sin_precio' ? 'Sin precio' : formatCOP(i.unit_cost)}
          {i.price_source === 'ultimo_lote' && ' *'}
        </span>
      ),
    },
    {
      key: 'subtotal',
      header: 'Subtotal',
      align: 'right',
      render: (i) => <span className={clsx('tabular-nums', !i.is_required && 'text-slate-400 line-through')}>{formatCOP(i.subtotal)}</span>,
    },
    ...(canEdit
      ? [
          {
            key: 'actions',
            header: '',
            align: 'right' as const,
            render: (i: RecipeItem) => (
              <div className="flex justify-end gap-1">
                <button type="button" className="btn-ghost" onClick={() => setEditing(i)} title="Editar cantidad">
                  <Pencil className="h-4 w-4" aria-hidden />
                  <span className="sr-only">Editar {i.product_name}</span>
                </button>
                <button type="button" className="btn-ghost hover:text-danger-700" onClick={() => setRemoving(i)} title="Quitar de la receta">
                  <Trash2 className="h-4 w-4" aria-hidden />
                  <span className="sr-only">Quitar {i.product_name}</span>
                </button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const handleRemove = async () => {
    if (!removing) return;
    try {
      await remove.mutateAsync(removing.id);
      toast.success('Insumo quitado de la receta');
      setRemoving(null);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo quitar el insumo'));
    }
  };

  return (
    <>
      <DataTable
        data={items}
        columns={columns}
        rowKey={(i) => i.id}
        emptyMessage="La receta está vacía. Agrega los insumos que se gastan en cada examen."
        toolbar={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-500">Cantidades en la unidad de medida de cada producto. Costos con el precio promedio del stock actual.</p>
            {canEdit && (
              <div className="flex gap-2">
                <button type="button" className="btn-secondary" onClick={() => setAdding(true)}>
                  <Plus className="h-4 w-4" aria-hidden /> Agregar rápido
                </button>
                <Link to={`/procedimientos/${procedure.id}/receta`} className="btn-primary">
                  <ListChecks className="h-4 w-4" aria-hidden /> Editar receta
                </Link>
              </div>
            )}
          </div>
        }
      />
      {items.length > 0 && (
        <div className="mt-3 flex items-center justify-end gap-4 rounded-xl bg-primary-50 px-5 py-3">
          <span className="text-sm font-medium text-primary-900">Total insumos directos por examen</span>
          <span className="text-lg font-semibold tabular-nums text-primary-900">{formatCOP(direct_cost)}</span>
        </div>
      )}
      {items.some((i) => i.price_source === 'ultimo_lote') && (
        <p className="mt-2 text-right text-xs text-warning-700">* Sin stock actual: se usa el costo del último lote recibido.</p>
      )}

      <RecipeItemModal
        open={adding || editing != null}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
        procedureId={procedure.id}
        item={editing}
        existingProductIds={items.map((i) => i.product_id)}
      />
      <Modal
        open={removing != null}
        onClose={() => setRemoving(null)}
        busy={remove.isPending}
        size="sm"
        title="¿Quitar este insumo de la receta?"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRemoving(null)} disabled={remove.isPending}>
              Cancelar
            </button>
            <button type="button" className="btn-danger" onClick={handleRemove} disabled={remove.isPending}>
              {remove.isPending ? 'Quitando…' : 'Sí, quitar'}
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          <strong>{removing?.product_name}</strong> dejará de descontarse en los próximos exámenes. Los exámenes ya registrados conservan su consumo.
        </p>
      </Modal>
    </>
  );
}

function CostTab({ procedureId }: { procedureId: number }) {
  const cost = useProcedureCost(procedureId);
  if (cost.isLoading || !cost.data) {
    return <div className="h-48 animate-pulse rounded-xl bg-slate-100" />;
  }
  const c = cost.data;
  const parts = [
    { label: 'Insumos directos', value: c.direct_cost, detail: 'Según la receta y el precio promedio del stock' },
    {
      label: 'Mano de obra',
      value: c.labor_cost,
      detail: c.labor_rate_per_minute ? `${formatCOP(c.labor_rate_per_minute)} por minuto del personal` : 'Sin costos de personal configurados',
    },
    {
      label: 'Costos indirectos',
      value: c.overhead_cost,
      detail: c.monthly_exam_volume ? `Repartidos entre ${formatNumber(c.monthly_exam_volume)} exámenes/mes` : 'Falta el volumen mensual de exámenes',
    },
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="card p-5">
        <h3 className="mb-4 font-semibold text-slate-900">Costo por examen</h3>
        <dl className="space-y-4">
          {parts.map((p) => {
            const share = c.total_cost > 0 ? (p.value / c.total_cost) * 100 : 0;
            return (
              <div key={p.label}>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-sm font-medium text-slate-700">{p.label}</dt>
                  <dd className="tabular-nums text-slate-900">
                    {formatCOP(p.value)} <span className="text-xs text-slate-500">({formatNumber(share)}%)</span>
                  </dd>
                </div>
                <div className="mt-1 h-2 rounded-full bg-slate-100" aria-hidden>
                  <div className="h-2 rounded-full bg-primary-500" style={{ width: `${share}%` }} />
                </div>
                <p className="mt-1 text-xs text-slate-500">{p.detail}</p>
              </div>
            );
          })}
        </dl>
        <div className="mt-5 flex items-baseline justify-between border-t border-slate-200 pt-4">
          <span className="font-semibold text-slate-900">Costo total</span>
          <span className="text-2xl font-semibold tabular-nums text-slate-900">{formatCOP(c.total_cost)}</span>
        </div>
        {c.warnings.length > 0 && (
          <ul className="mt-4 space-y-1 rounded-lg bg-warning-50 p-3 text-sm text-warning-700">
            {c.warnings.map((w) => (
              <li key={w} className="flex gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                {w}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-5">
        <h3 className="mb-1 font-semibold text-slate-900">Tarifas pactadas</h3>
        <p className="mb-4 text-sm text-slate-500">Cuánto paga cada contrato activo frente al costo total estimado</p>
        {c.rates.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">Ningún contrato activo tiene tarifa para este examen.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                <tr className="border-b border-slate-200">
                  <th className="py-2 pr-3">Contrato</th>
                  <th className="py-2 pr-3 text-right">Tarifa</th>
                  <th className="py-2 pr-3 text-right">Margen</th>
                  <th className="py-2 text-right">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {c.rates.map((r) => (
                  <tr key={r.contract_id}>
                    <td className="py-2 pr-3">{r.entity_name}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatCOP(r.agreed_rate)}</td>
                    <td className={clsx('py-2 pr-3 text-right tabular-nums', r.margin < 0 ? 'text-danger-700' : 'text-slate-800')}>
                      {formatCOP(r.margin)}
                    </td>
                    <td className="py-2 text-right">
                      <Badge tone={r.margin < 0 ? 'danger' : r.margin_percentage < 15 ? 'warning' : 'success'} icon>
                        {r.margin < 0 ? 'Pérdida ' : ''}
                        {formatNumber(r.margin_percentage)}%
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function HistoryTab({ procedureId }: { procedureId: number }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const exams = useExams(procedureId, page);

  const columns: Column<ExamLog>[] = [
    { key: 'date', header: 'Fecha', render: (e) => <span className="whitespace-nowrap">{formatDateTime(e.performed_at)}</span> },
    { key: 'patient', header: 'Paciente', render: (e) => e.patient_identifier ?? '—' },
    { key: 'contract', header: 'Contrato', render: (e) => e.entity_name ?? 'Particular' },
    { key: 'cost', header: 'Costo calculado', align: 'right', render: (e) => <span className="tabular-nums">{formatCOP(e.total_cost)}</span> },
    {
      key: 'margin',
      header: 'Margen',
      align: 'right',
      hideOnMobile: true,
      render: (e) =>
        e.margin == null ? (
          '—'
        ) : (
          <span className={clsx('tabular-nums', e.margin < 0 ? 'text-danger-700' : 'text-success-700')}>{formatCOP(e.margin)}</span>
        ),
    },
    { key: 'user', header: 'Registró', hideOnMobile: true, render: (e) => e.performed_by ?? '—' },
  ];

  return (
    <>
      <DataTable
        data={exams.data?.data}
        columns={columns}
        rowKey={(e) => e.id}
        loading={exams.isFetching}
        onRowClick={(e) => setSelected(e.id)}
        emptyMessage="Aún no se han registrado exámenes de este procedimiento"
        pagination={{ page, pages: exams.data?.pages ?? 1, total: exams.data?.total ?? 0, onPageChange: setPage }}
      />
      <ExamDetailModal examId={selected} onClose={() => setSelected(null)} />
    </>
  );
}

export default function ProcedureDetailPage() {
  const { id } = useParams();
  const procedureId = Number(id);
  const { user } = useAuth();
  const procedure = useProcedure(procedureId);
  const [tab, setTab] = useState<Tab>('receta');
  const [examOpen, setExamOpen] = useState(false);

  if (procedure.isLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary-500" aria-hidden /> Cargando procedimiento…
      </div>
    );
  }
  if (procedure.isError || !procedure.data) {
    return (
      <div className="py-20 text-center text-slate-600">
        No se encontró el procedimiento.{' '}
        <Link to="/procedimientos" className="text-primary-700 hover:underline">
          Volver
        </Link>
      </div>
    );
  }

  const p = procedure.data;
  const canEdit = permissions.editCosting(user?.role);
  const tabs: { id: Tab; label: string }[] = [
    { id: 'receta', label: 'Receta' },
    { id: 'costeo', label: 'Costeo completo' },
    { id: 'historial', label: 'Historial' },
  ];

  return (
    <>
      <Link to="/procedimientos" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Procedimientos
      </Link>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="font-mono text-sm text-slate-500">CUPS {p.cups_code}</p>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-slate-900">{p.name}</h1>
            {!p.is_active && <Badge>Inactivo</Badge>}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {[p.section?.name, p.estimated_minutes ? `${p.estimated_minutes} min` : 'Sin tiempo estimado', p.requires_specialist ? 'Requiere bacteriólogo(a)' : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {p.description && <p className="mt-2 max-w-2xl text-sm text-slate-600">{p.description}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {p.is_active && permissions.registerExams(user?.role) && (
            <button type="button" className="btn-primary" onClick={() => setExamOpen(true)}>
              <ClipboardPlus className="h-4 w-4" aria-hidden /> Registrar examen
            </button>
          )}
          {canEdit && (
            <Link to={`/procedimientos/${p.id}/editar`} className="btn-secondary">
              <Pencil className="h-4 w-4" aria-hidden /> Editar
            </Link>
          )}
        </div>
      </div>

      <div role="tablist" aria-label="Información del procedimiento" className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={clsx(
              '-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
              tab === t.id ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-500 hover:text-slate-800',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'receta' && <RecipeTab procedure={p} canEdit={canEdit} />}
        {tab === 'costeo' && <CostTab procedureId={p.id} />}
        {tab === 'historial' && <HistoryTab procedureId={p.id} />}
      </div>

      <RegisterExamModal open={examOpen} onClose={() => setExamOpen(false)} procedure={p} />
    </>
  );
}
