import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import Combobox from '@/components/ui/Combobox';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { sectionOrderService } from '@/services/sectionOrderApi';
import type { SectionOrder, SectionOrderStatus } from '@/services/sectionOrderApi';

const STATUS_META: Record<SectionOrderStatus, { label: string; tone: BadgeTone }> = {
  borrador: { label: 'Borrador', tone: 'neutral' },
  enviado: { label: 'Enviado', tone: 'info' },
  revisado: { label: 'Revisado', tone: 'success' },
  consolidado: { label: 'Consolidado', tone: 'success' },
  cancelado: { label: 'Cancelado', tone: 'danger' },
};

const MONTHS = Array.from({ length: 12 }, (_, i) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - i);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
});

function NuevoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [period, setPeriod] = useState(() => MONTHS[0]);
  const [sectionId, setSectionId] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const sections = useQuery({
    queryKey: ['section-orders', 'sections'],
    queryFn: () => sectionOrderService.sections().then((r) => r.data),
    enabled: open,
  });

  const create = useMutation({
    mutationFn: (data: Parameters<typeof sectionOrderService.create>[0]) => sectionOrderService.create(data),
    onSuccess: (r) => {
      toast.success(`Pedido ${r.data.number} creado`);
      qc.invalidateQueries({ queryKey: ['section-orders'] });
      onClose();
      setErr(null);
    },
    onError: (e) => setErr(getErrorMessage(e)),
  });

  const sectionOptions = (sections.data ?? []).map((s) => ({ value: s.id, label: s.name }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nuevo pedido de sección"
      footer={
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancelar</button>
          <button
            className="btn-primary"
            disabled={!sectionId || !period || create.isPending}
            onClick={() => create.mutate({ period, section_id: sectionId!, notes: notes || null })}
          >
            Crear pedido
          </button>
        </div>
      }
    >
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}
      <div className="space-y-4">
        <div>
          <label className="label">Período <span className="text-red-500">*</span></label>
          <select className="input mt-1 w-full" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <Combobox
          label="Sección"
          options={sectionOptions}
          value={sectionId}
          onChange={setSectionId}
          placeholder="Selecciona la sección…"
          required
        />
        <div>
          <label className="label">Notas</label>
          <textarea className="input mt-1 w-full" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

export default function SectionOrdersPage() {
  const { user } = useAuth();
  const p = permissions;
  const canCreate = p.createSectionOrder(user?.role);
  const canReview = p.reviewSectionOrder(user?.role);

  const [period, setPeriod] = useState('');
  const [status, setStatus] = useState<SectionOrderStatus | ''>('');
  const [newOpen, setNewOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['section-orders', period, status],
    queryFn: () => sectionOrderService.list({
      period: period || undefined,
      status: (status as SectionOrderStatus) || undefined,
    }).then((r) => r.data),
  });

  const cols: Column<SectionOrder>[] = [
    { key: 'number', header: 'Número', render: (o) => o.number },
    { key: 'section', header: 'Sección', render: (o) => o.section?.name ?? `Sección ${o.section_id}` },
    { key: 'period', header: 'Período', render: (o) => o.period },
    {
      key: 'status',
      header: 'Estado',
      render: (o) => {
        const m = STATUS_META[o.status];
        return <Badge tone={m.tone}>{m.label}</Badge>;
      },
    },
    { key: 'created_at', header: 'Creado', render: (o) => formatDate(o.created_at) },
    { key: 'items', header: 'Productos', render: (o) => String(o.items?.length ?? 0) },
    {
      key: 'link',
      header: '',
      render: (o) => (
        <Link to={`/pedidos/seccion/${o.id}`} className="flex items-center gap-1 text-sm text-accent hover:underline">
          Ver <ChevronRight className="h-4 w-4" />
        </Link>
      ),
    },
  ];

  const pendingReview = (data ?? []).filter((o) => o.status === 'enviado').length;

  return (
    <div className="page-container">
      <PageHeader
        title="Pedidos por sección"
        description="Pedidos mensuales de cada sección del laboratorio (AD-LAB-FP-25)"
        actions={
          canCreate ? (
            <button className="btn-primary flex items-center gap-2" onClick={() => setNewOpen(true)}>
              <Plus className="h-4 w-4" /> Nuevo pedido
            </button>
          ) : undefined
        }
      />

      {canReview && pendingReview > 0 && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Hay <strong>{pendingReview}</strong> pedido{pendingReview > 1 ? 's' : ''} enviado{pendingReview > 1 ? 's' : ''} pendiente{pendingReview > 1 ? 's' : ''} de revisión.
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-3">
        <select className="input w-40" value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="">Todos los períodos</option>
          {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select className="input w-44" value={status} onChange={(e) => setStatus(e.target.value as SectionOrderStatus | '')}>
          <option value="">Todos los estados</option>
          {(Object.entries(STATUS_META) as [SectionOrderStatus, { label: string }][]).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <SkeletonRows columns={7} rows={6} />
      ) : (
        <DataTable
          columns={cols}
          data={data ?? []}
          rowKey={(o) => o.id}
          emptyMessage="No hay pedidos de sección para los filtros seleccionados."
        />
      )}

      <NuevoModal open={newOpen} onClose={() => setNewOpen(false)} />
    </div>
  );
}
