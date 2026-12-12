import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import ConfirmModal from '@/components/ui/ConfirmModal';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useWarehouses } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import { formatCOP, formatDate, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { physicalCountService } from '@/services/labApi';
import type { PhysicalCountListItem, PhysicalCountStatus } from '@/types';

const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

export const COUNT_STATUS: Record<PhysicalCountStatus, { label: string; tone: BadgeTone }> = {
  en_proceso: { label: 'En proceso', tone: 'warning' },
  finalizado: { label: 'Finalizado', tone: 'success' },
};

/** Último día del mes anterior si hoy es 1–5 (conteo atrasado), si no hoy. */
function suggestedDate(): string {
  const today = todayBogota();
  const [y, m, d] = today.split('-').map(Number);
  if (d > 5) return today;
  const last = new Date(Date.UTC(y, m - 1, 0));
  return last.toISOString().slice(0, 10);
}

function NewCountModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: warehouses = [] } = useWarehouses();
  const [warehouseId, setWarehouseId] = useState('');
  const [date, setDate] = useState(suggestedDate);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: physicalCountService.open,
    onSuccess: ({ data }) => {
      qc.invalidateQueries({ queryKey: ['physical-counts'] });
      toast.success(`Conteo abierto con ${data.summary.items} lotes`);
      navigate(`/inventario/conteos/${data.id}`);
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!warehouseId) return setError('Selecciona la bodega o nevera');
    setError(null);
    create.mutate({ warehouse_id: Number(warehouseId), performed_date: date, notes: emptyToNull(notes) });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nuevo conteo físico"
      description="El sistema toma la lista de lotes con existencias en esa ubicación. Luego anota lo que hay realmente."
      busy={create.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="count-form" className="btn-primary" disabled={create.isPending}>
            Abrir conteo
          </button>
        </>
      }
    >
      <form id="count-form" onSubmit={submit} className="space-y-4">
        <SelectField
          label="Bodega o nevera"
          required
          value={warehouseId}
          onChange={setWarehouseId}
          placeholder="Selecciona…"
          options={warehouses.map((w) => ({ value: w.id, label: w.name }))}
        />
        <FormField
          label="Fecha del conteo"
          type="date"
          required
          value={date}
          max={todayBogota()}
          onChange={setDate}
          hint="El conteo del laboratorio es el último día de cada mes"
        />
        <FormField label="Observaciones" multiline rows={2} value={notes} onChange={setNotes} />
        {error && <p className="text-sm text-danger-700">{error}</p>}
      </form>
    </Modal>
  );
}

export default function PhysicalCountsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [status, setStatus] = useState<PhysicalCountStatus | ''>('');
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<PhysicalCountListItem | null>(null);
  const deleteMut = useMutation({
    mutationFn: (id: number) => physicalCountService.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['physical-counts'] });
      toast.success('Conteo eliminado');
      setDeleting(null);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const canCount = permissions.physicalCount(user?.role);
  const counts = useQuery({
    queryKey: ['physical-counts', status],
    queryFn: async () => (await physicalCountService.list({ status: status || undefined })).data,
  });

  const columns: Column<PhysicalCountListItem>[] = [
    { key: 'date', header: 'Fecha', sortValue: (c) => c.performed_date, render: (c) => <span className="whitespace-nowrap">{formatDate(c.performed_date)}</span> },
    { key: 'warehouse', header: 'Ubicación', sortValue: (c) => c.warehouse, render: (c) => <span className="font-medium text-slate-900">{c.warehouse}</span> },
    { key: 'status', header: 'Estado', render: (c) => <Badge tone={COUNT_STATUS[c.status].tone}>{COUNT_STATUS[c.status].label}</Badge> },
    {
      key: 'progress',
      header: 'Contados',
      align: 'right',
      render: (c) => (
        <span className="tabular-nums">
          {c.summary.counted} de {c.summary.items}
        </span>
      ),
    },
    { key: 'diff', header: 'Con diferencia', align: 'right', render: (c) => <span className="tabular-nums">{c.summary.with_difference}</span> },
    {
      key: 'missing',
      header: 'Faltante',
      align: 'right',
      hideOnMobile: true,
      render: (c) => <span className="tabular-nums">{c.summary.value_missing ? formatCOP(c.summary.value_missing) : '—'}</span>,
    },
    {
      key: 'surplus',
      header: 'Sobrante',
      align: 'right',
      hideOnMobile: true,
      render: (c) => <span className="tabular-nums">{c.summary.value_surplus ? formatCOP(c.summary.value_surplus) : '—'}</span>,
    },
    { key: 'by', header: 'Abrió', hideOnMobile: true, render: (c) => c.performed_by ?? '—' },
    ...(canCount
      ? [{
          key: 'actions' as const,
          header: '',
          align: 'right' as const,
          render: (c: PhysicalCountListItem) =>
            c.status === 'en_proceso' ? (
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <span onClick={stopPropagation} role="presentation">
                <button
                  type="button"
                  className="rounded p-1 text-slate-400 hover:bg-danger-50 hover:text-danger-600"
                  title="Eliminar conteo"
                  onClick={() => setDeleting(c)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </span>
            ) : null,
        }]
      : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Conteo físico"
        description="Conteo mensual de la bodega y las neveras. Las diferencias se justifican y el ajuste al inventario lo aplica coordinación."
        actions={
          canCount && (
            <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
              <ClipboardCheck className="h-4 w-4" aria-hidden /> Nuevo conteo
            </button>
          )
        }
      />
      <DataTable
        data={counts.data}
        columns={columns}
        rowKey={(c) => c.id}
        loading={counts.isLoading}
        emptyMessage="Todavía no hay conteos"
        onRowClick={(c) => navigate(`/inventario/conteos/${c.id}`)}
        searchText={(c) => `${c.warehouse} ${c.name}`}
        toolbar={
          <SelectField
            value={status}
            onChange={(v) => setStatus(v as PhysicalCountStatus | '')}
            placeholder="Todos los estados"
            aria-label="Estado"
            options={Object.entries(COUNT_STATUS).map(([value, s]) => ({ value, label: s.label }))}
          />
        }
      />
      <NewCountModal open={open} onClose={() => setOpen(false)} />
      <ConfirmModal
        open={!!deleting}
        title="Eliminar conteo"
        message={
          deleting
            ? `¿Eliminar «${deleting.warehouse}» del ${formatDate(deleting.performed_date)}? Esta acción no se puede deshacer, pero queda registrada en la auditoría.`
            : ''
        }
        confirmLabel="Eliminar"
        danger
        busy={deleteMut.isPending}
        onConfirm={() => deleting && deleteMut.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
