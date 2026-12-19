import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertOctagon, AlertTriangle, Boxes, Plus, XCircle, Zap } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import NewLotModal from '@/components/inventory/NewLotModal';
import LotQuickEditModal from '@/components/lots/LotQuickEditModal';
import { ExpiryBadge, LotStatusBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import KPICard from '@/components/ui/KPICard';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useWarehouses } from '@/hooks/useProducts';
import { expiryLevel, formatCOP, formatDate, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { lotService } from '@/services/api';
import type { Lot } from '@/types';

type Filter = '' | 'ok' | 'warning' | 'critical' | 'expired';

const FILTERS = [
  { value: 'ok', label: 'Verde: más de 1 año' },
  { value: 'warning', label: 'Amarillo: 6 a 12 meses' },
  { value: 'critical', label: 'Rojo: menos de 6 meses' },
  { value: 'expired', label: 'Vencidos' },
];

const value = (l: Lot) => l.current_quantity * l.unit_cost;

/** Todos los lotes con existencias, en orden FEFO, con semáforo de vencimiento. */
export default function LotListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canQuickEdit = permissions.quickEditProducts(user?.role);
  const canAddLot = permissions.registerLots(user?.role);
  const [filter, setFilter] = useState<Filter>('');
  const [editLot, setEditLot] = useState<Lot | null>(null);
  const [showNewLot, setShowNewLot] = useState(false);
  // Búsqueda que llega desde la barra superior (?q=)
  const [params] = useSearchParams();
  const initialQuery = params.get('q') ?? '';
  const [warehouse, setWarehouse] = useState('');
  const { data: warehouses = [] } = useWarehouses();
  const lots = useQuery({
    queryKey: ['lots', 'all'],
    queryFn: async () => (await lotService.list({ include_expired: true })).data,
  });

  const withStock = useMemo(() => (lots.data ?? []).filter((l) => l.current_quantity > 0), [lots.data]);
  const rows = useMemo(
    () =>
      withStock.filter(
        (l) => (!filter || expiryLevel(l.expiry_date) === filter) && (!warehouse || String(l.warehouse_id) === warehouse),
      ),
    [withStock, filter, warehouse],
  );

  const totals = useMemo(() => {
    const t = { total: 0, warning: 0, critical: 0, expired: 0 };
    for (const l of withStock) {
      const v = value(l);
      t.total += v;
      const level = expiryLevel(l.expiry_date);
      if (level === 'warning') t.warning += v;
      if (level === 'critical') t.critical += v;
      if (level === 'expired') t.expired += v;
    }
    return t;
  }, [withStock]);

  const columns: Column<Lot>[] = [
    {
      key: 'product',
      header: 'Producto',
      sortValue: (l) => l.product?.name ?? '',
      render: (l) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{l.product?.name ?? `Producto #${l.product_id}`}</p>
          {l.product?.internal_code && <p className="font-mono text-xs text-slate-500">{l.product.internal_code}</p>}
        </div>
      ),
    },
    { key: 'lot', header: 'Lote', sortValue: (l) => l.lot_number, render: (l) => <span className="font-mono text-xs">{l.lot_number}</span> },
    { key: 'warehouse', header: 'Bodega', hideOnMobile: true, render: (l) => l.warehouse?.name ?? '—' },
    { key: 'supplier', header: 'Proveedor', hideOnMobile: true, render: (l) => l.supplier?.business_name ?? '—' },
    { key: 'qty', header: 'Cantidad', align: 'right', sortValue: (l) => l.current_quantity, render: (l) => <span className="tabular-nums">{formatNumber(l.current_quantity)}</span> },
    { key: 'value', header: 'Valor', align: 'right', sortValue: value, render: (l) => <span className="tabular-nums">{formatCOP(value(l))}</span> },
    { key: 'expiry', header: 'Vence', sortValue: (l) => l.expiry_date, render: (l) => (
      <div className="flex flex-col items-start gap-1">
        <span className="tabular-nums">{formatDate(l.expiry_date)}</span>
        <ExpiryBadge date={l.expiry_date} />
      </div>
    ) },
    { key: 'status', header: 'Estado', hideOnMobile: true, render: (l) => <LotStatusBadge status={l.status} /> },
    ...(canQuickEdit
      ? [{
          key: 'actions' as const,
          header: 'Acciones',
          align: 'right' as const,
          render: (l: Lot) => (
            <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="btn-ghost" title="Edición rápida" onClick={() => setEditLot(l)}>
                <Zap className="h-4 w-4" aria-hidden />
                <span className="sr-only">Editar lote {l.lot_number}</span>
              </button>
            </div>
          ),
        }]
      : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lotes"
        description="Existencias por lote en orden FEFO (primero vence, primero sale). El valor es cantidad × costo unitario."
        actions={
          canAddLot && (
            <button type="button" className="btn-primary" onClick={() => setShowNewLot(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Nuevo lote
            </button>
          )
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPICard label="Valor en inventario" value={formatCOP(totals.total)} icon={Boxes} loading={lots.isLoading} />
        <KPICard label="Vence en 6 a 12 meses" value={formatCOP(totals.warning)} icon={AlertTriangle} tone="warning" loading={lots.isLoading} />
        <KPICard label="Vence en menos de 6 meses" value={formatCOP(totals.critical)} icon={AlertOctagon} tone="danger" loading={lots.isLoading} />
        <KPICard label="Ya vencido (pérdida)" value={formatCOP(totals.expired)} icon={XCircle} tone="danger" loading={lots.isLoading} />
      </div>

      <div>
        <DataTable
          key={initialQuery}
          initialSearch={initialQuery}
          data={rows}
          columns={columns}
          rowKey={(l) => l.id}
          loading={lots.isLoading}
          emptyMessage="No hay lotes con existencias para este filtro"
          searchText={(l) => `${l.product?.name ?? ''} ${l.product?.internal_code ?? ''} ${l.lot_number} ${l.supplier?.business_name ?? ''}`}
          searchPlaceholder="Buscar producto, lote o proveedor"
          onRowClick={(l) => navigate(`/productos/${l.product_id}`)}
          toolbar={
            <div className="flex flex-wrap gap-2">
              <SelectField value={filter} onChange={(v) => setFilter(v as Filter)} options={FILTERS} placeholder="Todos los vencimientos" aria-label="Vencimiento" />
              <SelectField
                value={warehouse}
                onChange={setWarehouse}
                options={warehouses.map((w) => ({ value: w.id, label: w.name }))}
                placeholder="Todas las bodegas"
                aria-label="Bodega"
              />
            </div>
          }
        />
      </div>

      <LotQuickEditModal lot={editLot} onClose={() => setEditLot(null)} />
      <NewLotModal open={showNewLot} onClose={() => setShowNewLot(false)} />
    </div>
  );
}
