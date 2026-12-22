import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, FileText, Send, Package, Trash2, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import ConfirmModal from '@/components/ui/ConfirmModal';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { siteOrderService } from '@/services/siteOrderApi';
import type { SiteOrderItem } from '@/services/siteOrderApi';

const STATUS_META: Record<string, { label: string; tone: BadgeTone }> = {
  borrador: { label: 'Borrador', tone: 'neutral' },
  enviado: { label: 'Enviado', tone: 'info' },
  entregado: { label: 'Entregado', tone: 'success' },
  cancelado: { label: 'Cancelado', tone: 'danger' },
};

const MESES = [
  '', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export default function SiteOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canEdit = user ? permissions.siteOrders.edit(user.role) : false;

  const [confirmAction, setConfirmAction] = useState<'send' | 'cancel' | 'delete' | null>(null);
  const [downloading, setDownloading] = useState<'xlsx' | 'pdf' | null>(null);

  const handleDownload = async (format: 'xlsx' | 'pdf') => {
    setDownloading(format);
    try {
      if (format === 'xlsx') await siteOrderService.downloadExcel(Number(id));
      else await siteOrderService.downloadPdf(Number(id));
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setDownloading(null);
    }
  };

  const order = useQuery({
    queryKey: ['site-order', id],
    queryFn: () => siteOrderService.get(Number(id)).then(r => r.data),
    enabled: !!id,
  });

  const sendMut = useMutation({
    mutationFn: () => siteOrderService.send(Number(id)),
    onSuccess: () => {
      toast.success('Pedido enviado');
      qc.invalidateQueries({ queryKey: ['site-order', id] });
      qc.invalidateQueries({ queryKey: ['site-orders'] });
      setConfirmAction(null);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const cancelMut = useMutation({
    mutationFn: () => siteOrderService.cancel(Number(id)),
    onSuccess: () => {
      toast.success('Pedido cancelado');
      qc.invalidateQueries({ queryKey: ['site-order', id] });
      qc.invalidateQueries({ queryKey: ['site-orders'] });
      setConfirmAction(null);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: () => siteOrderService.remove(Number(id)),
    onSuccess: () => {
      toast.success('Pedido eliminado');
      qc.invalidateQueries({ queryKey: ['site-orders'] });
      navigate('/pedidos-sedes');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const data = order.data;

  const columns: Column<SiteOrderItem>[] = [
    { key: 'product_name', header: 'Producto', render: (row) => row.product_name },
    { key: 'presentation', header: 'Presentación', render: (row) => row.presentation ?? '-' },
    { key: 'default_supplier', header: 'Proveedor', render: (row) => row.default_supplier ?? '-' },
    { key: 'quantity', header: 'Cantidad pedida', render: (row) => row.quantity },
    { key: 'quantity_delivered', header: 'Entregada', render: (row) => row.quantity_delivered ?? '-' },
    { key: 'notes', header: 'Notas', render: (row) => row.notes ?? '-' },
  ];

  if (order.isLoading) return <div className="p-6"><SkeletonRows columns={5} rows={8} /></div>;
  if (!data) return <p className="p-6 text-muted">Pedido no encontrado.</p>;

  const meta = STATUS_META[data.status] ?? { label: data.status, tone: 'neutral' as BadgeTone };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${data.order_number} — ${data.location_name}`}
        description={`${MESES[data.month]} ${data.year}`}
        actions={
          <div className="flex gap-2">
            <button
              onClick={() => handleDownload('xlsx')}
              disabled={downloading === 'xlsx'}
              className="inline-flex items-center gap-2 rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              {downloading === 'xlsx' ? 'Descargando…' : 'Excel'}
            </button>
            <button
              onClick={() => handleDownload('pdf')}
              disabled={downloading === 'pdf'}
              className="inline-flex items-center gap-2 rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50"
            >
              <FileText className="h-4 w-4" />
              {downloading === 'pdf' ? 'Descargando…' : 'PDF'}
            </button>
            {canEdit && data.status === 'borrador' && (
              <button
                onClick={() => setConfirmAction('send')}
                className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
              >
                <Send className="h-4 w-4" />
                Enviar
              </button>
            )}
            {canEdit && (data.status === 'borrador' || data.status === 'enviado') && (
              <button
                onClick={() => setConfirmAction('cancel')}
                className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50"
              >
                <XCircle className="h-4 w-4" />
                Cancelar
              </button>
            )}
            {canEdit && (data.status === 'borrador' || data.status === 'cancelado') && (
              <button
                onClick={() => setConfirmAction('delete')}
                className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50"
              >
                <Trash2 className="h-4 w-4" />
                Eliminar
              </button>
            )}
          </div>
        }
      />

      <div className="flex items-center gap-3 mb-2">
        <button onClick={() => navigate('/pedidos-sedes')} className="text-muted hover:text-ink text-sm flex items-center gap-1">
          <ArrowLeft className="h-4 w-4" /> Volver al listado
        </button>
        <Badge tone={meta.tone}>{meta.label}</Badge>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-line bg-white p-4 shadow-sm">
          <p className="text-xs text-muted">Productos</p>
          <p className="text-2xl font-bold text-ink">{data.items.length}</p>
        </div>
        <div className="rounded-xl border border-line bg-white p-4 shadow-sm">
          <p className="text-xs text-muted">Creado</p>
          <p className="text-sm font-medium text-ink">{formatDate(data.created_at)}</p>
        </div>
        {data.sent_at && (
          <div className="rounded-xl border border-line bg-white p-4 shadow-sm">
            <p className="text-xs text-muted">Enviado</p>
            <p className="text-sm font-medium text-ink">{formatDate(data.sent_at)}</p>
          </div>
        )}
        {data.delivered_at && (
          <div className="rounded-xl border border-line bg-white p-4 shadow-sm">
            <p className="text-xs text-muted">Entregado</p>
            <p className="text-sm font-medium text-ink">{formatDate(data.delivered_at)}</p>
          </div>
        )}
      </div>

      {data.notes && (
        <div className="rounded-xl border border-line bg-white p-4 shadow-sm">
          <p className="text-xs text-muted mb-1">Observaciones</p>
          <p className="text-sm text-ink">{data.notes}</p>
        </div>
      )}

      <div className="rounded-xl border border-line bg-white shadow-sm">
        <div className="border-b border-line p-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
            <Package className="h-5 w-5 text-muted" />
            Productos del pedido
          </h3>
        </div>
        <DataTable columns={columns} data={data.items} rowKey={(r) => r.id} />
      </div>

      <ConfirmModal
        open={confirmAction === 'send'}
        title="Enviar pedido"
        message={`¿Enviar el pedido ${data.order_number} a ${data.location_name}?`}
        confirmLabel="Enviar"
        onConfirm={() => sendMut.mutate()}
        onClose={() => setConfirmAction(null)}
        busy={sendMut.isPending}
      />
      <ConfirmModal
        open={confirmAction === 'cancel'}
        title="Cancelar pedido"
        message={`¿Cancelar el pedido ${data.order_number}?`}
        confirmLabel="Cancelar pedido"
        danger
        onConfirm={() => cancelMut.mutate()}
        onClose={() => setConfirmAction(null)}
        busy={cancelMut.isPending}
      />
      <ConfirmModal
        open={confirmAction === 'delete'}
        title="Eliminar pedido"
        message={`¿Eliminar permanentemente el pedido ${data.order_number}? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        danger
        onConfirm={() => deleteMut.mutate()}
        onClose={() => setConfirmAction(null)}
        busy={deleteMut.isPending}
      />
    </div>
  );
}
