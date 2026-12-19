import { useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, FileText, History, Loader2, PackageCheck, Pencil, Send, Truck, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useParams } from 'react-router-dom';

import InvoicesCard from '@/components/orders/InvoicesCard';
import { ReasonModal, ReceiveModal } from '@/components/orders/OrderModals';
import { ExpiryBadge } from '@/components/ui/Badge';
import { useAuth } from '@/hooks/useAuth';
import { useOrder, useOrderAction } from '@/hooks/usePurchasing';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDate, formatDateTime } from '@/lib/format';
import { canAuditCategory, permissions } from '@/lib/permissions';
import { OrderStatusBadge } from '@/lib/purchasing';
import { purchaseOrderService } from '@/services/api';
import type { OrderStatus } from '@/types';
import { PageSkeleton } from '@/components/ui/Skeleton';

const fmtQty = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 2 });

export default function PurchaseOrderDetailPage() {
  const { id } = useParams();
  const orderId = Number(id);
  const { user } = useAuth();
  const order = useOrder(orderId);
  const action = useOrderAction(orderId);
  const [modal, setModal] = useState<'reject' | 'cancel' | 'receive' | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  if (order.isLoading) {
    return (
      <PageSkeleton label="Cargando…" />
    );
  }
  if (!order.data) {
    return (
      <div className="py-20 text-center">
        <p className="text-slate-700">{getErrorMessage(order.error, 'Pedido no encontrado')}</p>
        <Link to="/orders" className="mt-3 inline-block text-primary-600 hover:underline">
          Volver a pedidos
        </Link>
      </div>
    );
  }

  const o = order.data;
  const role = user?.role;
  const is = (...s: OrderStatus[]) => s.includes(o.status);
  const canEdit = permissions.editOrders(role);
  const canApprove = permissions.approveOrders(role);
  const canReceive = permissions.receiveOrders(role);

  const run = async (a: Parameters<typeof action.mutateAsync>[0], message: string) => {
    try {
      await action.mutateAsync(a);
      toast.success(message);
      setModal(null);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo completar la acción'));
    }
  };

  const download = async () => {
    setDownloading(true);
    try {
      const name = await purchaseOrderService.download(o.id);
      toast.success(`Descargado: ${name}`);
    } catch (error) {
      toast.error(await blobErrorMessage(error, 'No se pudo generar el Excel'));
    } finally {
      setDownloading(false);
    }
  };

  const downloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      const name = await purchaseOrderService.downloadPdf(o.id);
      toast.success(`Descargado: ${name}`);
    } catch (error) {
      toast.error(await blobErrorMessage(error, 'No se pudo generar el PDF'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const busy = action.isPending;
  const DownloadButton = (
    <>
      <button type="button" className="btn-secondary" onClick={download} disabled={downloading}>
        {downloading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />} Descargar Excel
      </button>
      <button type="button" className="btn-secondary" onClick={downloadPdf} disabled={downloadingPdf}>
        {downloadingPdf ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileText className="h-4 w-4" aria-hidden />} Descargar PDF
      </button>
    </>
  );

  return (
    <>
      <Link to="/orders" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Pedidos
      </Link>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold text-slate-900">{o.order_number}</h1>
            <OrderStatusBadge status={o.status} />
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {permissions.viewSuppliers(role) ? (
              <Link to={`/suppliers/${o.supplier.id}`} className="font-medium text-primary-700 hover:underline">
                {o.supplier.business_name}
              </Link>
            ) : (
              o.supplier.business_name
            )}
            {o.supplier.nit && ` · NIT ${o.supplier.nit}`}
            {o.supplier.contact_name && ` · ${o.supplier.contact_name}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAuditCategory(role, 'pedidos') && (
            <Link to={`/admin/audit?entity_type=purchase_order&entity_id=${o.id}&label=${encodeURIComponent(o.order_number)}`} className="btn-ghost">
              <History className="h-4 w-4" aria-hidden /> Ver historial
            </Link>
          )}
          {is('borrador') && canEdit && (
            <>
              <Link to={`/orders/${o.id}/edit`} className="btn-secondary">
                <Pencil className="h-4 w-4" aria-hidden /> Editar
              </Link>
              <button type="button" className="btn-primary" disabled={busy} onClick={() => run({ type: 'submit' }, 'Pedido enviado a aprobación')}>
                <Send className="h-4 w-4" aria-hidden /> Enviar a aprobación
              </button>
            </>
          )}
          {is('pendiente_aprobacion') && canApprove && (
            <>
              <button type="button" className="btn-primary" disabled={busy} onClick={() => run({ type: 'approve' }, 'Pedido aprobado')}>
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Aprobar
              </button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setModal('reject')}>
                <XCircle className="h-4 w-4" aria-hidden /> Rechazar
              </button>
            </>
          )}
          {is('aprobado') && canEdit && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => run({ type: 'send' }, 'Pedido marcado como enviado al proveedor')}>
              <Truck className="h-4 w-4" aria-hidden /> Marcar como enviado
            </button>
          )}
          {is('aprobado', 'enviado', 'parcialmente_recibido') && canReceive && (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => setModal('receive')}>
              <PackageCheck className="h-4 w-4" aria-hidden /> Registrar recepción
            </button>
          )}
          {permissions.viewOrders(role) && DownloadButton}
          {is('borrador', 'aprobado', 'enviado', 'parcialmente_recibido') && canEdit && (
            <button type="button" className="btn-ghost text-danger-700" disabled={busy} onClick={() => setModal('cancel')}>
              Cancelar pedido
            </button>
          )}
        </div>
      </div>

      {o.status === 'borrador' && o.rejection_reason && (
        <p className="mb-4 rounded-lg border border-warning-500/40 bg-warning-50 px-4 py-3 text-sm text-warning-700">
          <span className="font-medium">Devuelto por el aprobador:</span> {o.rejection_reason}
        </p>
      )}
      {o.status === 'cancelado' && (
        <p className="mb-4 rounded-lg border border-red-200 bg-danger-50 px-4 py-3 text-sm text-danger-700">
          <span className="font-medium">Cancelado</span> el {formatDateTime(o.cancelled_at)} por {o.cancelled_by_name ?? '—'}: {o.cancel_reason}
        </p>
      )}

      <dl className="card mb-6 grid gap-x-6 gap-y-3 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Info label="Fecha del pedido" value={formatDateTime(o.created_at)} />
        <Info label="Solicitante" value={o.requested_by_name ?? '—'} />
        <Info label="Aprobador" value={o.approved_by_name ? `${o.approved_by_name} · ${formatDateTime(o.approved_at)}` : '—'} />
        <Info label="Enviado al proveedor" value={o.sent_at ? `${o.sent_by_name ?? '—'} · ${formatDateTime(o.sent_at)}` : '—'} />
        <Info label="Entrega esperada" value={o.expected_delivery ? formatDate(o.expected_delivery) : 'A convenir'} />
        <Info label="Última recepción" value={o.received_at ? formatDateTime(o.received_at) : '—'} />
        <Info label="Origen" value={o.generated ? 'Pedido sugerido (stock útil bajo el mínimo)' : 'Manual'} />
        {o.notes && <Info label="Notas" value={o.notes} wide />}
      </dl>

      <section className="card mb-6 overflow-hidden">
        <h2 className="border-b border-slate-200 px-5 py-3 text-base font-semibold text-slate-900">Productos</h2>
        <div className="relative overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left">Producto</th>
                <th className="px-4 py-3 text-right">Cantidad</th>
                <th className="px-4 py-3 text-right">Recibido</th>
                <th className="px-4 py-3 text-right">Precio unitario</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {o.items.map((i) => (
                <tr key={i.id}>
                  <td className="px-4 py-2">
                    <p className="font-medium text-slate-900">{i.product_name}</p>
                    <p className="text-xs text-slate-500">{[i.internal_code, i.presentation].filter(Boolean).join(' · ')}</p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">
                    {fmtQty(i.quantity)} <span className="text-xs text-slate-500">{i.unit}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">
                    {i.quantity_received > 0 ? fmtQty(i.quantity_received) : '—'}
                    {i.pending > 0 && i.quantity_received > 0 && <span className="block text-xs text-warning-700">faltan {fmtQty(i.pending)}</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatCOP(i.unit_price)}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatCOP(i.total_price)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50">
              <tr>
                <td colSpan={4} className="px-4 py-2 text-right text-slate-600">Subtotal</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatCOP(o.subtotal)}</td>
              </tr>
              <tr>
                <td colSpan={4} className="px-4 py-2 text-right text-slate-600">IVA ({o.tax_rate.toLocaleString('es-CO')} %)</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatCOP(o.tax)}</td>
              </tr>
              <tr className="font-semibold text-slate-900">
                <td colSpan={4} className="px-4 py-2 text-right">Total</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatCOP(o.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {o.lots.length > 0 && (
        <section className="card overflow-hidden">
          <h2 className="border-b border-slate-200 px-5 py-3 text-base font-semibold text-slate-900">Lotes recibidos</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {o.lots.map((l) => (
              <li key={l.lot_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5">
                <span className="font-medium text-slate-900">{l.product_name}</span>
                <span className="font-mono text-xs">Lote {l.lot_number}</span>
                <span className="tabular-nums">{fmtQty(l.quantity)}</span>
                <span className="text-slate-500">recibido {formatDate(l.received_date)}</span>
                {l.warehouse && <span className="text-slate-600">en {l.warehouse}</span>}
                {l.arrival_temperature != null && (
                  <span className="tabular-nums text-slate-600">llegó a {l.arrival_temperature.toFixed(1).replace('.', ',')} °C</span>
                )}
                <span className="ml-auto">
                  <ExpiryBadge date={l.expiry_date} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {['enviado', 'parcialmente_recibido', 'recibido', 'aprobado'].includes(o.status) && (
        <div className="mt-6">
          <InvoicesCard orderId={o.id} title="Facturas del pedido" />
        </div>
      )}

      <ReasonModal
        open={modal === 'reject'}
        title="Rechazar pedido"
        description="El pedido vuelve a borrador para que el solicitante lo corrija."
        confirmLabel="Rechazar"
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(reason) => run({ type: 'reject', reason }, 'Pedido devuelto a borrador')}
      />
      <ReasonModal
        open={modal === 'cancel'}
        title="Cancelar pedido"
        description={o.status === 'parcialmente_recibido' ? 'Lo ya recibido se conserva; se cancela lo pendiente.' : 'Esta acción no se puede deshacer.'}
        confirmLabel="Cancelar pedido"
        danger
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(reason) => run({ type: 'cancel', reason }, 'Pedido cancelado')}
      />
      <ReceiveModal
        open={modal === 'receive'}
        order={o}
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(data) =>
          run(
            { type: 'receive', data },
            data.incident
              ? 'Recepción registrada e incidente asociado al pedido'
              : 'Recepción registrada: lotes creados y stock actualizado',
          )
        }
      />
    </>
  );
}

function Info({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2 lg:col-span-4' : undefined}>
      <dt className="text-xs font-medium text-slate-600">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line text-slate-800">{value}</dd>
    </div>
  );
}
