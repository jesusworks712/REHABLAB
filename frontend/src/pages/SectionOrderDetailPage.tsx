import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle, Send, Trash2, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import ConfirmModal from '@/components/ui/ConfirmModal';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { sectionOrderService } from '@/services/sectionOrderApi';
import type { SectionOrder, SectionOrderLine, SectionOrderStatus } from '@/services/sectionOrderApi';

const STATUS_META: Record<SectionOrderStatus, { label: string; tone: BadgeTone }> = {
  borrador: { label: 'Borrador', tone: 'neutral' },
  enviado: { label: 'Enviado', tone: 'info' },
  revisado: { label: 'Revisado', tone: 'success' },
  consolidado: { label: 'Consolidado', tone: 'success' },
  cancelado: { label: 'Cancelado', tone: 'danger' },
};

function EditLineModal({ order, open, onClose }: { order: SectionOrder; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [lines, setLines] = useState<{ product_id: number; name: string; unit: string; requested_quantity: number; notes: string }[]>([]);
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const products = useQuery({
    queryKey: ['section-orders', 'products', order.section_id],
    queryFn: () => sectionOrderService.sectionProducts(order.section_id).then((r) => r.data),
    enabled: open,
  });

  useEffect(() => {
    if (open && products.data) {
      const existing = new Map(order.items.map((i) => [i.product_id, i]));
      setLines(
        products.data.map((p) => {
          const ex = existing.get(p.id);
          return {
            product_id: p.id,
            name: p.name,
            unit: p.unit?.symbol ?? '',
            requested_quantity: ex ? Number(ex.requested_quantity) : 0,
            notes: ex?.notes ?? '',
          };
        })
      );
      setNotes(order.notes ?? '');
      setErr(null);
    }
  }, [open, products.data, order]);

  const save = async () => {
    setLoading(true);
    setErr(null);
    try {
      const payload = lines.filter((l) => l.requested_quantity > 0).map((l) => ({
        product_id: l.product_id,
        requested_quantity: l.requested_quantity,
        notes: l.notes || null,
      }));
      await sectionOrderService.update(order.id, { lines: payload, notes: notes || null });
      qc.invalidateQueries({ queryKey: ['section-order', order.id] });
      toast.success('Pedido actualizado');
      onClose();
    } catch (e) {
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Editar líneas del pedido"
      footer={
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancelar</button>
          <button className="btn-primary" onClick={save} disabled={loading}>Guardar</button>
        </div>
      }
    >
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}
      <div className="mb-3">
        <label className="label">Notas generales</label>
        <textarea className="input mt-1 w-full" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div className="max-h-96 overflow-y-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs font-medium text-muted">
              <th className="pb-2 pr-3">Producto</th>
              <th className="pb-2 pr-3 w-28">Cant.</th>
              <th className="pb-2 w-32">Notas</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.product_id} className="border-b last:border-0">
                <td className="py-2 pr-3">
                  {l.name}
                  {l.unit && <span className="ml-1 text-xs text-muted">({l.unit})</span>}
                </td>
                <td className="py-2 pr-3">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    className="input w-24"
                    value={l.requested_quantity}
                    onChange={(e) => {
                      const updated = [...lines];
                      updated[i] = { ...l, requested_quantity: Number(e.target.value) };
                      setLines(updated);
                    }}
                  />
                </td>
                <td className="py-2">
                  <input
                    type="text"
                    className="input w-full"
                    value={l.notes}
                    placeholder="Opcional"
                    onChange={(e) => {
                      const updated = [...lines];
                      updated[i] = { ...l, notes: e.target.value };
                      setLines(updated);
                    }}
                  />
                </td>
              </tr>
            ))}
            {products.isLoading && <tr><td colSpan={3} className="py-4 text-center text-muted">Cargando productos…</td></tr>}
            {!products.isLoading && lines.length === 0 && (
              <tr><td colSpan={3} className="py-4 text-center text-muted">No hay productos en esta sección.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function ReviewModal({ order, open, onClose }: { order: SectionOrder; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [approvals, setApprovals] = useState<Record<number, number>>({});
  const [reviewNotes, setReviewNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open) {
      const init: Record<number, number> = {};
      order.items.forEach((it) => { init[it.id] = Number(it.requested_quantity); });
      setApprovals(init);
      setReviewNotes('');
      setErr(null);
    }
  }, [open, order]);

  const save = async () => {
    setLoading(true);
    setErr(null);
    try {
      const lines = order.items.map((it) => ({ item_id: it.id, approved_quantity: approvals[it.id] ?? 0 }));
      await sectionOrderService.review(order.id, { lines, review_notes: reviewNotes || null });
      qc.invalidateQueries({ queryKey: ['section-order', order.id] });
      toast.success('Pedido revisado');
      onClose();
    } catch (e) {
      setErr(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Revisar pedido de sección"
      footer={
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancelar</button>
          <button className="btn-primary" onClick={save} disabled={loading}>Aprobar cantidades</button>
        </div>
      }
    >
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-xs font-medium text-muted">
            <th className="pb-2 pr-3 text-left">Producto</th>
            <th className="pb-2 pr-3 text-right">Solicitado</th>
            <th className="pb-2 text-right">Aprobado</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((it) => (
            <tr key={it.id} className="border-b last:border-0">
              <td className="py-2 pr-3">{it.product?.name ?? `Producto ${it.product_id}`}</td>
              <td className="py-2 pr-3 text-right text-muted">{it.requested_quantity}</td>
              <td className="py-2 text-right">
                <input
                  type="number"
                  min={0}
                  step={1}
                  className="input w-24"
                  value={approvals[it.id] ?? ''}
                  onChange={(e) => setApprovals((prev) => ({ ...prev, [it.id]: Number(e.target.value) }))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4">
        <label className="label">Notas de revisión</label>
        <textarea className="input mt-1 w-full" rows={2} value={reviewNotes} onChange={(e) => setReviewNotes(e.target.value)} />
      </div>
    </Modal>
  );
}

export default function SectionOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const qc = useQueryClient();
  const p = permissions;

  const [editOpen, setEditOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [reason, setReason] = useState('');

  const { data: order, isLoading } = useQuery({
    queryKey: ['section-order', Number(id)],
    queryFn: () => sectionOrderService.get(Number(id)).then((r) => r.data),
    enabled: !!id,
  });

  const submit = useMutation({
    mutationFn: () => sectionOrderService.submit(Number(id)),
    onSuccess: () => { toast.success('Pedido enviado a revisión'); qc.invalidateQueries({ queryKey: ['section-order', Number(id)] }); },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const cancel = useMutation({
    mutationFn: (r: string) => sectionOrderService.cancel(Number(id), r),
    onSuccess: () => {
      toast.success('Pedido cancelado');
      qc.invalidateQueries({ queryKey: ['section-order', Number(id)] });
      setCancelOpen(false);
      setReason('');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const returnOrder = useMutation({
    mutationFn: (r: string) => sectionOrderService.returnOrder(Number(id), r),
    onSuccess: () => {
      toast.success('Pedido devuelto a borrador');
      qc.invalidateQueries({ queryKey: ['section-order', Number(id)] });
      setReturnOpen(false);
      setReason('');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (isLoading || !order) return <PageSkeleton label="Cargando pedido…" />;

  const meta = STATUS_META[order.status];
  const canEdit = p.createSectionOrder(user?.role) && order.status === 'borrador';
  const canSubmit = canEdit && order.items.some((i) => i.requested_quantity > 0);
  const canReview = p.reviewSectionOrder(user?.role) && order.status === 'enviado';
  const canReturn = p.reviewSectionOrder(user?.role) && order.status === 'enviado';
  const canCancel = p.createSectionOrder(user?.role) && ['borrador', 'enviado'].includes(order.status);

  const cols: Column<SectionOrderLine>[] = [
    { key: 'product', header: 'Producto', render: (l) => l.product?.name ?? `Producto ${l.product_id}` },
    { key: 'suggested', header: 'Sugerido', render: (l) => l.suggested_quantity != null ? String(l.suggested_quantity) : '—' },
    { key: 'requested', header: 'Solicitado', render: (l) => String(l.requested_quantity) },
    { key: 'approved', header: 'Aprobado', render: (l) => l.approved_quantity != null ? String(l.approved_quantity) : '—' },
    { key: 'notes', header: 'Notas', render: (l) => l.notes ?? '—' },
  ];

  return (
    <div className="page-container">
      <div className="mb-4">
        <button onClick={() => navigate('/pedidos/seccion')} className="flex items-center gap-1 text-sm text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Volver a pedidos de sección
        </button>
      </div>

      <PageHeader
        title={order.number}
        description={`${order.section?.name ?? ''} · Período ${order.period}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <button className="btn-secondary" onClick={() => setEditOpen(true)}>
                Editar líneas
              </button>
            )}
            {canSubmit && (
              <button className="btn-primary flex items-center gap-2" onClick={() => submit.mutate()}>
                <Send className="h-4 w-4" /> Enviar a revisión
              </button>
            )}
            {canReview && (
              <button className="btn-primary flex items-center gap-2" onClick={() => setReviewOpen(true)}>
                <CheckCircle className="h-4 w-4" /> Revisar
              </button>
            )}
            {canReturn && (
              <button className="btn-secondary flex items-center gap-2" onClick={() => setReturnOpen(true)}>
                <XCircle className="h-4 w-4" /> Devolver
              </button>
            )}
            {canCancel && (
              <button className="btn-danger flex items-center gap-2" onClick={() => setCancelOpen(true)}>
                <Trash2 className="h-4 w-4" /> Cancelar
              </button>
            )}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap gap-4 text-sm text-muted">
        <span>Estado: <Badge tone={meta.tone}>{meta.label}</Badge></span>
        <span>Creado: {formatDate(order.created_at)}</span>
        {order.submitted_at && <span>Enviado: {formatDate(order.submitted_at)}</span>}
        {order.reviewed_at && <span>Revisado: {formatDate(order.reviewed_at)}</span>}
        {order.consolidated_at && <span>Consolidado: {formatDate(order.consolidated_at)}</span>}
      </div>

      {order.notes && (
        <div className="mb-4 rounded-lg border border-line bg-canvas px-4 py-3 text-sm">{order.notes}</div>
      )}
      {order.review_notes && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <strong>Notas de revisión:</strong> {order.review_notes}
        </div>
      )}
      {order.cancel_reason && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <strong>Motivo de cancelación:</strong> {order.cancel_reason}
        </div>
      )}

      <DataTable
        columns={cols}
        data={order.items}
        rowKey={(l) => l.id}
        emptyMessage="Sin líneas. Edita el pedido para agregar productos."
      />

      <EditLineModal order={order} open={editOpen} onClose={() => setEditOpen(false)} />
      <ReviewModal order={order} open={reviewOpen} onClose={() => setReviewOpen(false)} />

      <ConfirmModal
        open={cancelOpen}
        title="Cancelar pedido"
        message={
          <div>
            <p className="mb-2">Esta acción no se puede deshacer. Ingresa el motivo:</p>
            <textarea className="input w-full" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        }
        confirmLabel="Cancelar pedido"
        danger
        onConfirm={() => { if (reason.trim()) cancel.mutate(reason); }}
        onClose={() => { setCancelOpen(false); setReason(''); }}
      />

      <ConfirmModal
        open={returnOpen}
        title="Devolver a borrador"
        message={
          <div>
            <p className="mb-2">El pedido volverá a borrador para que lo corrijan. Ingresa el motivo:</p>
            <textarea className="input w-full" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        }
        confirmLabel="Devolver"
        onConfirm={() => { if (reason.trim()) returnOrder.mutate(reason); }}
        onClose={() => { setReturnOpen(false); setReason(''); }}
      />
    </div>
  );
}
