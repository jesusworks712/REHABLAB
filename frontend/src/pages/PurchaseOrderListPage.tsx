import { useState } from 'react';
import { Loader2, Plus, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useGenerateOrders, useOrders, useSupplierList } from '@/hooks/usePurchasing';
import { getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDate, formatDateTime } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { ORDER_STATUS, OrderStatusBadge } from '@/lib/purchasing';
import type { GenerateResult, OrderListItem, OrderStatus } from '@/types';

export default function PurchaseOrderListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = (params.get('estado') ?? '') as OrderStatus | '';
  const supplierId = params.get('proveedor') ?? '';
  const from = params.get('desde') ?? '';
  const to = params.get('hasta') ?? '';
  const search = params.get('q') ?? '';
  const page = Number(params.get('pagina') ?? '1') || 1;
  const [result, setResult] = useState<GenerateResult | null>(null);

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('pagina' in changes)) next.delete('pagina');
    setParams(next, { replace: true });
  };

  const orders = useOrders({
    status: status || undefined,
    supplier_id: supplierId ? Number(supplierId) : undefined,
    fecha_inicio: from || undefined,
    fecha_fin: to || undefined,
    search: search || undefined,
    page,
  });
  // El auxiliar ve pedidos (para recibirlos) pero no el módulo de proveedores: sin filtro por proveedor
  const verProveedores = permissions.viewSuppliers(user?.role);
  const suppliers = useSupplierList({ active: '', per_page: 200 }, verProveedores);
  const generate = useGenerateOrders();
  const canEdit = permissions.editOrders(user?.role);

  const handleGenerate = async () => {
    try {
      const r = await generate.mutateAsync();
      if (r.orders.length === 1 && r.skipped.length === 0) {
        toast.success(`Borrador ${r.orders[0].order_number} creado`);
        navigate(`/orders/${r.orders[0].id}`);
      } else {
        setResult(r);
      }
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo generar el pedido sugerido'));
    }
  };

  const columns: Column<OrderListItem>[] = [
    {
      key: 'number',
      header: 'Número',
      sortValue: (o) => o.order_number,
      render: (o) => (
        <div>
          <p className="font-medium text-slate-900">{o.order_number}</p>
          {o.generated && <p className="text-xs text-slate-500">Desde pedido sugerido</p>}
        </div>
      ),
    },
    { key: 'supplier', header: 'Proveedor', sortValue: (o) => o.supplier_name, render: (o) => o.supplier_name },
    { key: 'date', header: 'Fecha', sortValue: (o) => o.created_at, render: (o) => <span className="whitespace-nowrap">{formatDateTime(o.created_at)}</span> },
    { key: 'items', header: 'Ítems', align: 'center', sortValue: (o) => o.items_count, render: (o) => o.items_count },
    { key: 'total', header: 'Total', align: 'right', sortValue: (o) => o.total, render: (o) => <span className="tabular-nums">{formatCOP(o.total)}</span> },
    { key: 'status', header: 'Estado', sortValue: (o) => o.status, render: (o) => <OrderStatusBadge status={o.status} /> },
    { key: 'requester', header: 'Solicitante', hideOnMobile: true, render: (o) => o.requested_by_name ?? '—' },
    { key: 'delivery', header: 'Entrega esperada', hideOnMobile: true, render: (o) => (o.expected_delivery ? formatDate(o.expected_delivery) : '—') },
  ];

  return (
    <>
      <PageHeader
        title="Pedidos de compra"
        description="Del pedido sugerido a la recepción: borrador, aprobación y entrada al inventario"
        actions={
          canEdit && (
            <>
              <button type="button" className="btn-secondary" onClick={handleGenerate} disabled={generate.isPending}>
                {generate.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
                Generar pedido sugerido
              </button>
              <Link to="/orders/new" className="btn-primary">
                <Plus className="h-4 w-4" aria-hidden /> Nuevo pedido manual
              </Link>
            </>
          )
        }
      />
      <DataTable
        data={orders.data?.data}
        columns={columns}
        rowKey={(o) => o.id}
        loading={orders.isFetching}
        onRowClick={(o) => navigate(`/orders/${o.id}`)}
        emptyMessage={status || supplierId || from || to || search ? 'Ningún pedido coincide con los filtros' : 'Aún no hay pedidos. Genera el pedido sugerido para empezar.'}
        pagination={{
          page,
          pages: orders.data?.pages ?? 1,
          total: orders.data?.total ?? 0,
          onPageChange: (p) => update({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <>
            <div className="sm:w-44">
              <SearchInput value={search} onChange={(v) => update({ q: v || null })} placeholder="PO-2026-…" label="Buscar por número" />
            </div>
            <SelectField
              aria-label="Filtrar por estado"
              className="sm:w-52"
              value={status}
              onChange={(v) => update({ estado: v || null })}
              placeholder="Todos los estados"
              options={(Object.keys(ORDER_STATUS) as OrderStatus[]).map((s) => ({ value: s, label: ORDER_STATUS[s].label }))}
            />
            {verProveedores && (
              <SelectField
                aria-label="Filtrar por proveedor"
                className="sm:w-56"
                value={supplierId}
                onChange={(v) => update({ proveedor: v || null })}
                placeholder="Todos los proveedores"
                options={(suppliers.data?.data ?? []).map((s) => ({ value: s.id, label: s.business_name }))}
              />
            )}
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Desde
              <input type="date" className="input w-40" value={from} max={to || undefined} onChange={(e) => update({ desde: e.target.value || null })} />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Hasta
              <input type="date" className="input w-40" value={to} min={from || undefined} onChange={(e) => update({ hasta: e.target.value || null })} />
            </label>
          </>
        }
      />

      <Modal
        open={!!result}
        onClose={() => setResult(null)}
        title="Pedido sugerido"
        description="Productos con stock útil por debajo del mínimo, agrupados por proveedor"
        size="lg"
        footer={
          <button type="button" className="btn-primary" onClick={() => setResult(null)}>
            Entendido
          </button>
        }
      >
        {result && (
          <div className="space-y-4 text-sm">
            {result.orders.length === 0 ? (
              <p className="text-slate-600">No se creó ningún borrador.</p>
            ) : (
              <div>
                <p className="mb-2 font-medium text-slate-900">
                  {result.orders.length === 1 ? 'Se creó 1 borrador' : `Se crearon ${result.orders.length} borradores`} (uno por proveedor):
                </p>
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {result.orders.map((o) => (
                    <li key={o.id}>
                      <Link to={`/orders/${o.id}`} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-slate-50">
                        <span>
                          <span className="font-medium text-primary-700">{o.order_number}</span> · {o.supplier_name}
                        </span>
                        <span className="tabular-nums text-slate-600">
                          {o.items_count} ítems · {formatCOP(o.total)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.skipped.length > 0 && (
              <div>
                <p className="mb-2 font-medium text-slate-900">No incluidos:</p>
                <ul className="list-disc space-y-1 pl-5 text-slate-600">
                  {result.skipped.map((s) => (
                    <li key={s.product_id}>
                      <span className="text-slate-800">{s.product_name}</span>: {s.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
