import { useState } from 'react';
import clsx from 'clsx';
import { AlertTriangle, ArrowLeft, Clock, History, Mail, Package, Pencil, Phone, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { IncidentModal, ResolveIncidentModal, SupplierProductModal } from '@/components/suppliers/SupplierModals';
import Badge, { ActiveBadge } from '@/components/ui/Badge';
import ConfirmModal from '@/components/ui/ConfirmModal';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import KPICard from '@/components/ui/KPICard';
import { useAuth } from '@/hooks/useAuth';
import { useSupplier, useSupplierProduct } from '@/hooks/usePurchasing';
import { getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDate, formatDateTime } from '@/lib/format';
import { canAuditCategory, permissions } from '@/lib/permissions';
import { IncidentSeverityBadge, OrderStatusBadge, RatingBadge, incidentTypeLabel } from '@/lib/purchasing';
import type { SupplierDetail, SupplierIncident, SupplierOrderRow, SupplierProduct } from '@/types';
import { PageSkeleton } from '@/components/ui/Skeleton';

type Tab = 'productos' | 'pedidos' | 'incidentes';

export default function SupplierDetailPage() {
  const { id } = useParams();
  const supplierId = Number(id);
  const { user } = useAuth();
  const supplier = useSupplier(supplierId);
  const [tab, setTab] = useState<Tab>('productos');

  if (supplier.isLoading) {
    return (
      <PageSkeleton label="Cargando…" />
    );
  }
  if (!supplier.data) {
    return (
      <div className="py-20 text-center">
        <p className="text-slate-700">{getErrorMessage(supplier.error, 'Proveedor no encontrado')}</p>
        <Link to="/suppliers" className="mt-3 inline-block text-primary-600 hover:underline">
          Volver a proveedores
        </Link>
      </div>
    );
  }

  const s = supplier.data;
  const tabs: { id: Tab; label: string }[] = [
    { id: 'productos', label: `Productos (${s.products.length})` },
    { id: 'pedidos', label: `Historial de pedidos (${s.orders.length})` },
    { id: 'incidentes', label: `Incidentes (${s.incidents.length})` },
  ];

  return (
    <>
      <Link to="/suppliers" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Proveedores
      </Link>

      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-slate-900">{s.business_name}</h1>
            <ActiveBadge active={s.is_active} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {[s.code, s.nit && `NIT ${s.nit}`, s.city && `${s.city}${s.department ? `, ${s.department}` : ''}`, `Pago a ${s.payment_terms_days ?? 30} días`]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
            {s.contact_name && <span>{s.contact_name}</span>}
            {s.phone && (
              <a href={`tel:${s.phone}`} className="inline-flex items-center gap-1 hover:text-primary-700">
                <Phone className="h-4 w-4" aria-hidden /> {s.phone}
              </a>
            )}
            {s.email && (
              <a href={`mailto:${s.email}`} className="inline-flex items-center gap-1 hover:text-primary-700">
                <Mail className="h-4 w-4" aria-hidden /> {s.email}
              </a>
            )}
          </div>
          {s.notes && <p className="mt-2 max-w-2xl text-sm text-slate-500">{s.notes}</p>}
        </div>
        <div className="flex flex-wrap gap-2 self-start">
          {canAuditCategory(user?.role, 'proveedores') && (
            <Link to={`/admin/audit?entity_type=supplier&entity_id=${s.id}&label=${encodeURIComponent(s.business_name)}`} className="btn-ghost">
              <History className="h-4 w-4" aria-hidden /> Ver historial
            </Link>
          )}
          {permissions.editOrders(user?.role) && s.is_active && (
            <Link to={`/orders/new?supplier=${s.id}`} className="btn-secondary">
              <ShoppingCart className="h-4 w-4" aria-hidden /> Nuevo pedido
            </Link>
          )}
          {permissions.editSuppliers(user?.role) && (
            <Link to={`/suppliers/${s.id}/edit`} className="btn-secondary">
              <Pencil className="h-4 w-4" aria-hidden /> Editar
            </Link>
          )}
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KPICard label="Calificación" icon={AlertTriangle} value={<RatingBadge rating={s.stats.rating} />} detail={`${s.stats.rating.incidents_12m} incidentes en 12 meses`} tone={s.stats.rating.level === 'malo' ? 'danger' : s.stats.rating.level === 'regular' ? 'warning' : 'default'} />
        <KPICard label="Pedidos" icon={ShoppingCart} value={s.stats.total_orders} detail={`${s.stats.open_orders} abiertos · ${s.stats.received_orders} recibidos`} />
        <KPICard label="Monto comprado" icon={Package} value={formatCOP(s.stats.total_amount)} detail="Pedidos aprobados o recibidos" />
        <KPICard
          label="Entrega promedio"
          icon={Clock}
          value={s.stats.avg_delivery_days != null ? `${s.stats.avg_delivery_days.toLocaleString('es-CO')} días` : '—'}
          detail="De la aprobación a la recepción completa"
        />
      </div>

      <div role="tablist" aria-label="Información del proveedor" className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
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
        {tab === 'productos' && <ProductsTab supplier={s} canEdit={permissions.editSuppliers(user?.role)} />}
        {tab === 'pedidos' && <OrdersTab orders={s.orders} canOpen={permissions.viewOrders(user?.role)} />}
        {tab === 'incidentes' && <IncidentsTab supplier={s} />}
      </div>
    </>
  );
}

function ProductsTab({ supplier, canEdit }: { supplier: SupplierDetail; canEdit: boolean }) {
  const { remove } = useSupplierProduct(supplier.id);
  const [modal, setModal] = useState<{ open: boolean; editing: SupplierProduct | null }>({ open: false, editing: null });
  const [toRemove, setToRemove] = useState<SupplierProduct | null>(null);

  const quitar = async (p: SupplierProduct) => {
    try {
      await remove.mutateAsync(p.product_id);
      toast.success('Producto quitado del catálogo');
      setToRemove(null);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo quitar'));
    }
  };

  const columns: Column<SupplierProduct>[] = [
    {
      key: 'name',
      header: 'Producto',
      sortValue: (p) => p.product_name,
      render: (p) => (
        <Link to={`/productos/${p.product_id}`} className="font-medium text-slate-900 hover:text-primary-700" onClick={(e) => e.stopPropagation()}>
          {p.product_name}
          <span className="block text-xs font-normal text-slate-500">{[p.internal_code, p.presentation].filter(Boolean).join(' · ')}</span>
        </Link>
      ),
    },
    { key: 'sku', header: 'Ref. proveedor', hideOnMobile: true, render: (p) => p.supplier_sku ?? <span className="text-slate-400">—</span> },
    {
      key: 'price',
      header: 'Precio unitario',
      align: 'right',
      sortValue: (p) => p.unit_price,
      render: (p) => (p.unit_price != null ? <span className="tabular-nums">{formatCOP(p.unit_price)}{p.unit && <span className="text-xs text-slate-500"> / {p.unit}</span>}</span> : <span className="text-slate-400">Sin precio</span>),
    },
    { key: 'lead', header: 'Entrega', align: 'right', sortValue: (p) => p.lead_time_days, render: (p) => (p.lead_time_days != null ? `${p.lead_time_days} días` : '—') },
    { key: 'updated', header: 'Actualizado', hideOnMobile: true, sortValue: (p) => p.updated_at, render: (p) => formatDate(p.updated_at.slice(0, 10)) },
    ...(canEdit
      ? [
          {
            key: 'actions',
            header: '',
            align: 'right' as const,
            render: (p: SupplierProduct) => (
              <div className="flex justify-end gap-1">
                <button type="button" className="btn-ghost px-2" onClick={() => setModal({ open: true, editing: p })} aria-label={`Editar ${p.product_name}`}>
                  <Pencil className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" className="btn-ghost px-2 text-danger-700" onClick={() => setToRemove(p)} aria-label={`Quitar ${p.product_name}`}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <DataTable
        data={supplier.products}
        columns={columns}
        rowKey={(p) => p.id}
        searchText={(p) => `${p.product_name} ${p.internal_code ?? ''} ${p.supplier_sku ?? ''}`}
        searchPlaceholder="Buscar producto…"
        emptyMessage="Este proveedor aún no tiene productos en su catálogo"
        toolbar={
          canEdit && (
            <button type="button" className="btn-primary sm:ml-auto" onClick={() => setModal({ open: true, editing: null })}>
              <Plus className="h-4 w-4" aria-hidden /> Agregar producto
            </button>
          )
        }
      />
      <SupplierProductModal
        open={modal.open}
        editing={modal.editing}
        onClose={() => setModal({ open: false, editing: null })}
        supplierId={supplier.id}
        existingIds={supplier.products.map((p) => p.product_id)}
      />
      <ConfirmModal
        open={!!toRemove}
        title="Quitar producto del catálogo"
        message={
          <>
            «{toRemove?.product_name}» dejará de estar en el catálogo de {supplier.business_name}. Los pedidos ya hechos no cambian, pero
            los nuevos pedidos a este proveedor no podrán incluirlo.
          </>
        }
        confirmLabel="Quitar del catálogo"
        danger
        busy={remove.isPending}
        onConfirm={() => toRemove && quitar(toRemove)}
        onClose={() => setToRemove(null)}
      />
    </>
  );
}

function OrdersTab({ orders, canOpen }: { orders: SupplierOrderRow[]; canOpen: boolean }) {
  const navigate = useNavigate();
  const columns: Column<SupplierOrderRow>[] = [
    { key: 'number', header: 'Pedido', sortValue: (o) => o.order_number, render: (o) => <span className="font-medium text-slate-900">{o.order_number}</span> },
    { key: 'date', header: 'Fecha', sortValue: (o) => o.created_at, render: (o) => formatDateTime(o.created_at) },
    { key: 'items', header: 'Productos', align: 'center', render: (o) => o.items_count },
    { key: 'total', header: 'Monto', align: 'right', sortValue: (o) => o.total, render: (o) => <span className="tabular-nums">{formatCOP(o.total)}</span> },
    { key: 'status', header: 'Estado', sortValue: (o) => o.status, render: (o) => <OrderStatusBadge status={o.status} /> },
    { key: 'received', header: 'Recibido', hideOnMobile: true, render: (o) => (o.received_at ? formatDate(o.received_at.slice(0, 10)) : '—') },
  ];
  return (
    <DataTable
      data={orders}
      columns={columns}
      rowKey={(o) => o.id}
      onRowClick={canOpen ? (o) => navigate(`/orders/${o.id}`) : undefined}
      emptyMessage="Aún no hay pedidos a este proveedor"
    />
  );
}

function IncidentsTab({ supplier }: { supplier: SupplierDetail }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [resolving, setResolving] = useState<SupplierIncident | null>(null);
  const canResolve = permissions.resolveIncidents(user?.role);

  return (
    <>
      {canResolve ? (
        <div className="mb-4 flex justify-end">
          <Link to={`/suppliers/${supplier.id}/incidentes`} className="btn-primary">
            <Plus className="h-4 w-4" aria-hidden /> Registrar / ver incidentes
          </Link>
        </div>
      ) : (
        permissions.reportIncidents(user?.role) && (
          <div className="mb-4 flex justify-end">
            <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Registrar incidente
            </button>
          </div>
        )
      )}
      {supplier.incidents.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500">Sin incidentes registrados con este proveedor.</div>
      ) : (
        <ul className="space-y-3">
          {supplier.incidents.map((i) => (
            <li key={i.id} className={clsx('rounded-xl border p-4 shadow-card', i.resolved_at ? 'border-line bg-white' : 'border-warning-500/40 bg-warning-50/60')}>
              <div className="flex flex-wrap items-center gap-2">
                <IncidentSeverityBadge severity={i.severity} />
                <span className="font-medium text-slate-900">{incidentTypeLabel(i)}</span>
                {i.order_number && <Badge tone="neutral">{i.order_number}</Badge>}
                {i.lot_number && <Badge tone="neutral">Lote {i.lot_number}</Badge>}
                <span className="ml-auto text-xs text-slate-500">
                  {formatDateTime(i.created_at)} · {i.reported_by_name ?? '—'}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{i.description}</p>
              {i.resolved_at ? (
                <p className="mt-2 rounded-lg bg-success-50 px-3 py-2 text-sm text-success-700">
                  <span className="font-medium">Resuelto</span> el {formatDateTime(i.resolved_at)}
                  {i.resolved_by_name && ` por ${i.resolved_by_name}`}: {i.resolution}
                </p>
              ) : (
                canResolve && (
                  <button type="button" className="btn-secondary mt-3" onClick={() => setResolving(i)}>
                    Agregar resolución
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      <IncidentModal
        open={open}
        onClose={() => setOpen(false)}
        supplierId={supplier.id}
        supplierName={supplier.business_name}
        orders={supplier.orders.filter((o) => o.status !== 'borrador')}
      />
      <ResolveIncidentModal incident={resolving} onClose={() => setResolving(null)} />
    </>
  );
}
