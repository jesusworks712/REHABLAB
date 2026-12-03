import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';

import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { useOrders } from '@/hooks/usePurchasing';
import { getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDate, formatDateTime } from '@/lib/format';
import { purchaseOrderService } from '@/services/api';
import type { OrderListItem } from '@/types';

/** Bandeja de pedidos pendientes de aprobación (admin y coordinación). */
export default function PurchaseOrderApprovalPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const orders = useOrders({ status: 'pendiente_aprobacion', per_page: 100 });
  const [rejecting, setRejecting] = useState<OrderListItem | null>(null);
  const [reason, setReason] = useState('');

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['orders'] });
    qc.invalidateQueries({ queryKey: ['audit'] });
  };
  const approve = useMutation({
    mutationFn: (o: OrderListItem) => purchaseOrderService.approve(o.id),
    onSuccess: (_d, o) => {
      toast.success(`${o.order_number} aprobado`);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const reject = useMutation({
    mutationFn: ({ o, reason }: { o: OrderListItem; reason: string }) => purchaseOrderService.reject(o.id, reason),
    onSuccess: (_d, { o }) => {
      toast.success(`${o.order_number} devuelto a borrador`);
      setRejecting(null);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const columns: Column<OrderListItem>[] = [
    { key: 'number', header: 'Pedido', sortValue: (o) => o.order_number, render: (o) => <span className="font-mono text-xs font-medium">{o.order_number}</span> },
    { key: 'supplier', header: 'Proveedor', sortValue: (o) => o.supplier_name, render: (o) => o.supplier_name },
    { key: 'items', header: 'Productos', align: 'center', render: (o) => o.items_count },
    { key: 'total', header: 'Total', align: 'right', sortValue: (o) => o.total, render: (o) => <span className="tabular-nums">{formatCOP(o.total)}</span> },
    { key: 'by', header: 'Solicitó', hideOnMobile: true, render: (o) => o.requested_by_name ?? '—' },
    { key: 'date', header: 'Fecha', sortValue: (o) => o.created_at, render: (o) => <span className="text-xs">{formatDateTime(o.created_at)}</span> },
    { key: 'delivery', header: 'Entrega', hideOnMobile: true, render: (o) => (o.expected_delivery ? formatDate(o.expected_delivery) : 'A convenir') },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (o) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={approve.isPending} onClick={() => approve.mutate(o)}>
            <CheckCircle2 className="h-4 w-4" aria-hidden /> Aprobar
          </button>
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs text-danger-700"
            onClick={() => {
              setReason('');
              setRejecting(o);
            }}
          >
            <XCircle className="h-4 w-4" aria-hidden /> Rechazar
          </button>
        </div>
      ),
    },
  ];

  const total = (orders.data?.data ?? []).reduce((acc, o) => acc + o.total, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Aprobar pedidos"
        description={`Pedidos enviados a aprobación. Abre uno para revisar sus líneas antes de aprobarlo.${total ? ` Total pendiente: ${formatCOP(total)}.` : ''}`}
      />
      <div>
        <DataTable
          data={orders.data?.data}
          columns={columns}
          rowKey={(o) => o.id}
          loading={orders.isLoading}
          emptyMessage="No hay pedidos pendientes de aprobación"
          onRowClick={(o) => navigate(`/orders/${o.id}`)}
        />
      </div>
      <Modal
        open={!!rejecting}
        onClose={() => setRejecting(null)}
        title={`Rechazar ${rejecting?.order_number ?? ''}`}
        description="El pedido vuelve a borrador con el motivo para que el solicitante lo corrija."
        busy={reject.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRejecting(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={reason.trim().length < 5 || reject.isPending}
              onClick={() => rejecting && reject.mutate({ o: rejecting, reason: reason.trim() })}
            >
              Rechazar
            </button>
          </>
        }
      >
        <FormField label="Motivo" required multiline rows={3} value={reason} onChange={setReason} hint="Mínimo 5 caracteres" />
      </Modal>
    </div>
  );
}
