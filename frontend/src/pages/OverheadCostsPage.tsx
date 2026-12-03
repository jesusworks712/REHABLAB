import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

import OverheadModal, { CATEGORY_LABELS } from '@/components/costing/OverheadModal';
import Badge from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/hooks/useAuth';
import { useCostingSettings, useOverheadCosts, useRemoveOverhead, useUpdateExamVolume } from '@/hooks/useCosting';
import { getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDate, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import type { OverheadCost } from '@/types';

function VolumeCard({ canEdit }: { canEdit: boolean }) {
  const settings = useCostingSettings();
  const update = useUpdateExamVolume();
  const current = settings.data?.monthly_exam_volume ?? null;
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();

  useEffect(() => setValue(current ? String(current) : ''), [current]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1) {
      setError('Escribe un número entero mayor que cero');
      return;
    }
    try {
      await update.mutateAsync(n);
      toast.success('Volumen actualizado. Los costos por examen se recalcularon.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'No se pudo guardar'));
    }
  };

  return (
    <section className={`card mb-6 p-5 ${!current && !settings.isLoading ? 'border-warning-500 bg-warning-50' : ''}`}>
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div className="flex-1">
          <h2 className="font-semibold text-slate-900">Exámenes estimados por mes</h2>
          <p className="mt-1 text-sm text-slate-600">
            Los costos indirectos (servicios, arriendo, administración…) se reparten por igual entre este número de exámenes.
            {!current && !settings.isLoading && <strong className="block text-warning-700">Sin este dato, los costos indirectos no se asignan a los exámenes.</strong>}
          </p>
        </div>
        <div className="flex items-end gap-2">
          <FormField
            label="Exámenes/mes"
            className="w-36"
            inputMode="numeric"
            value={value}
            onChange={(v) => {
              setValue(v);
              setError(undefined);
            }}
            error={error}
            disabled={!canEdit}
          />
          {canEdit && (
            <button type="submit" className="btn-primary mb-[1px]" disabled={update.isPending || value === String(current ?? '')}>
              {update.isPending ? 'Guardando…' : 'Guardar'}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

export default function OverheadCostsPage() {
  const { user } = useAuth();
  const canView = permissions.viewOverhead(user?.role);
  const canEdit = permissions.editCosting(user?.role);
  const [page, setPage] = useState(1);
  const costs = useOverheadCosts(page, canView);
  const settings = useCostingSettings();
  const remove = useRemoveOverhead();

  const [editing, setEditing] = useState<OverheadCost | null>(null);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<OverheadCost | null>(null);

  if (!canView) {
    return (
      <div className="py-20 text-center text-slate-600">
        <Lock className="mx-auto mb-3 h-8 w-8 text-slate-400" aria-hidden />
        Esta sección incluye salarios y solo la ven coordinación, gerencia, auditoría y administración.
      </div>
    );
  }

  const volume = settings.data?.monthly_exam_volume ?? null;
  const rows = costs.data?.data ?? [];
  const total = rows.reduce((sum, c) => sum + c.monthly_amount, 0);

  const columns: Column<OverheadCost>[] = [
    {
      key: 'name',
      header: 'Nombre',
      sortValue: (c) => c.name,
      render: (c) => (
        <div>
          <p className="font-medium text-slate-900">{c.name}</p>
          {c.position && <p className="text-xs text-slate-500">{c.position}</p>}
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Tipo',
      sortValue: (c) => CATEGORY_LABELS[c.category],
      render: (c) => <Badge tone={c.category === 'mano_de_obra' ? 'info' : 'neutral'}>{CATEGORY_LABELS[c.category]}</Badge>,
    },
    { key: 'amount', header: 'Monto mensual', align: 'right', sortValue: (c) => c.monthly_amount, render: (c) => <span className="tabular-nums">{formatCOP(c.monthly_amount)}</span> },
    {
      key: 'method',
      header: 'Método de asignación',
      render: (c) =>
        c.category === 'mano_de_obra' ? (
          <span>
            Por tiempo del examen
            <span className="block text-xs text-slate-500">
              {c.monthly_hours ? `${formatNumber(c.monthly_hours)} h/mes · ${formatCOP(c.hourly_rate)}/h` : ''}
            </span>
          </span>
        ) : (
          <span>
            Igual por examen
            <span className="block text-xs text-slate-500">{volume ? `${formatCOP(c.monthly_amount / volume)} por examen` : 'Falta el volumen mensual'}</span>
          </span>
        ),
    },
    {
      key: 'valid',
      header: 'Vigencia',
      hideOnMobile: true,
      render: (c) => (
        <span className="whitespace-nowrap text-xs">
          {formatDate(c.effective_from)} – {c.effective_to ? formatDate(c.effective_to) : 'sin fin'}
        </span>
      ),
    },
    ...(canEdit
      ? [
          {
            key: 'actions',
            header: '',
            align: 'right' as const,
            render: (c: OverheadCost) => (
              <div className="flex justify-end gap-1">
                <button type="button" className="btn-ghost" onClick={() => setEditing(c)} title="Editar">
                  <Pencil className="h-4 w-4" aria-hidden />
                  <span className="sr-only">Editar {c.name}</span>
                </button>
                <button type="button" className="btn-ghost hover:text-danger-700" onClick={() => setRemoving(c)} title="Eliminar">
                  <Trash2 className="h-4 w-4" aria-hidden />
                  <span className="sr-only">Eliminar {c.name}</span>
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
      toast.success('Costo eliminado. Los costos por examen se recalcularon.');
      setRemoving(null);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo eliminar'));
    }
  };

  return (
    <>
      <PageHeader
        title="Costos indirectos"
        description="Mano de obra y gastos mensuales que se reparten en el costo de cada examen"
        actions={
          canEdit && (
            <button type="button" className="btn-primary" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Nuevo costo
            </button>
          )
        }
      />

      <VolumeCard canEdit={canEdit} />

      <DataTable
        data={costs.data?.data}
        columns={columns}
        rowKey={(c) => c.id}
        loading={costs.isFetching}
        emptyMessage="Aún no hay costos registrados. Empieza por los salarios del personal del laboratorio."
        pagination={{ page, pages: costs.data?.pages ?? 1, total: costs.data?.total ?? 0, onPageChange: setPage }}
      />
      {rows.length > 0 && (
        <div className="mt-3 flex items-center justify-end gap-4 rounded-xl bg-slate-100 px-5 py-3 text-sm">
          <span className="font-medium text-slate-700">Total mensual{costs.data && costs.data.pages > 1 ? ' (esta página)' : ''}</span>
          <span className="text-lg font-semibold tabular-nums text-slate-900">{formatCOP(total)}</span>
        </div>
      )}

      <OverheadModal
        open={creating || editing != null}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        cost={editing}
        monthlyVolume={volume}
      />
      <Modal
        open={removing != null}
        onClose={() => setRemoving(null)}
        busy={remove.isPending}
        size="sm"
        title="¿Eliminar este costo?"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRemoving(null)} disabled={remove.isPending}>
              Cancelar
            </button>
            <button type="button" className="btn-danger" onClick={handleRemove} disabled={remove.isPending}>
              {remove.isPending ? 'Eliminando…' : 'Sí, eliminar'}
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          <strong>{removing?.name}</strong> dejará de sumarse al costo de los exámenes desde ahora. Los exámenes ya registrados conservan su costo.
        </p>
      </Modal>
    </>
  );
}
