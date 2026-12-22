import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus } from 'lucide-react';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { formatDate } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { siteOrderService, siteLocationService } from '@/services/siteOrderApi';
import type { SiteOrderListItem } from '@/services/siteOrderApi';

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

export default function SiteOrderListPage() {
  const { user } = useAuth();
  const canEdit = user ? permissions.siteOrders.edit(user.role) : false;

  const [filterSede, setFilterSede] = useState<number | undefined>();
  const [filterStatus, setFilterStatus] = useState<string | undefined>();

  const locations = useQuery({
    queryKey: ['site-locations'],
    queryFn: () => siteLocationService.list().then(r => r.data),
  });

  const orders = useQuery({
    queryKey: ['site-orders', filterSede, filterStatus],
    queryFn: () => siteOrderService.list({
      site_location_id: filterSede,
      status: filterStatus,
    }).then(r => r.data),
  });

  const columns: Column<SiteOrderListItem>[] = [
    {
      key: 'order_number',
      header: 'Número',
      render: (row) => (
        <Link to={`/pedidos-sedes/${row.id}`} className="text-accent hover:underline font-medium">
          {row.order_number}
        </Link>
      ),
    },
    { key: 'location_name', header: 'Sede', render: (row) => row.location_name },
    {
      key: 'month',
      header: 'Período',
      render: (row) => `${MESES[row.month]} ${row.year}`,
    },
    { key: 'item_count', header: 'Productos', render: (row) => row.item_count },
    {
      key: 'status',
      header: 'Estado',
      render: (row) => {
        const meta = STATUS_META[row.status] ?? { label: row.status, tone: 'neutral' as BadgeTone };
        return <Badge tone={meta.tone}>{meta.label}</Badge>;
      },
    },
    {
      key: 'created_at',
      header: 'Creado',
      render: (row) => formatDate(row.created_at),
    },
    {
      key: 'actions',
      header: '',
      render: (row) => (
        <Link to={`/pedidos-sedes/${row.id}`} className="text-muted hover:text-accent">
          <ChevronRight className="w-5 h-5" />
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pedidos a sedes"
        description="Pedidos mensuales de insumos para las sedes del laboratorio"
        actions={
          canEdit ? (
            <Link
              to="/pedidos-sedes/nuevo"
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
            >
              <Plus className="w-4 h-4" />
              Nuevo pedido
            </Link>
          ) : undefined
        }
      />

      <div className="flex flex-wrap gap-3">
        <select
          value={filterSede ?? ''}
          onChange={(e) => setFilterSede(e.target.value ? Number(e.target.value) : undefined)}
          className="rounded-lg border border-line bg-white px-3 py-2 text-sm"
        >
          <option value="">Todas las sedes</option>
          {locations.data?.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>

        <select
          value={filterStatus ?? ''}
          onChange={(e) => setFilterStatus(e.target.value || undefined)}
          className="rounded-lg border border-line bg-white px-3 py-2 text-sm"
        >
          <option value="">Todos los estados</option>
          {Object.entries(STATUS_META).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
      </div>

      {orders.isLoading ? (
        <SkeletonRows columns={6} rows={6} />
      ) : (
        <DataTable columns={columns} data={orders.data ?? []} rowKey={(r) => r.id} />
      )}
    </div>
  );
}
