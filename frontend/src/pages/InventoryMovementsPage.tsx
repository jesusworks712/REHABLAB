import { Link, useSearchParams } from 'react-router-dom';

import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useMovements } from '@/hooks/useInventory';
import { useProductOptions } from '@/hooks/useProducts';
import { formatCOP, formatDate, formatDateTime } from '@/lib/format';
import { MOVEMENT_LABELS, MovementTypeBadge, signedQuantity } from '@/lib/movements';
import type { KardexEntry, MovementType } from '@/types';

const PER_PAGE = 50;
const TYPE_OPTIONS = (Object.keys(MOVEMENT_LABELS) as MovementType[]).map((t) => ({ value: t, label: MOVEMENT_LABELS[t] }));

const columns: Column<KardexEntry>[] = [
  { key: 'date', header: 'Fecha', render: (m) => <span className="whitespace-nowrap text-xs">{formatDateTime(m.movement_date)}</span> },
  {
    key: 'product',
    header: 'Producto',
    render: (m) => (
      <div className="min-w-[10rem]">
        <Link to={`/productos/${m.product_id}`} className="font-medium text-slate-900 hover:text-primary-700 hover:underline">
          {m.product_name}
        </Link>
        {(m.internal_code || m.section_name) && (
          <p className="text-xs text-slate-500">{[m.internal_code, m.section_name].filter(Boolean).join(' · ')}</p>
        )}
      </div>
    ),
  },
  {
    key: 'lot',
    header: 'Lote',
    render: (m) => (
      <div>
        <span className="font-mono text-xs">{m.lot_number}</span>
        {m.lot_expiry_date && <p className="text-xs text-muted">Vence {formatDate(m.lot_expiry_date)}</p>}
      </div>
    ),
  },
  { key: 'type', header: 'Tipo', render: (m) => <MovementTypeBadge type={m.movement_type} /> },
  { key: 'qty', header: 'Cantidad', align: 'right', render: (m) => signedQuantity(m) },
  { key: 'unit_cost', header: 'Costo unit.', align: 'right', hideOnMobile: true, render: (m) => formatCOP(m.unit_cost_at_movement) },
  { key: 'value', header: 'Valor', align: 'right', hideOnMobile: true, render: (m) => formatCOP(m.total_value) },
  { key: 'warehouse', header: 'Bodega', hideOnMobile: true, render: (m) => <span className="text-xs">{m.warehouse_name ?? '—'}</span> },
  { key: 'supplier', header: 'Proveedor', hideOnMobile: true, render: (m) => <span className="text-xs">{m.supplier_name ?? '—'}</span> },
  {
    key: 'detail',
    header: 'Documento / motivo',
    hideOnMobile: true,
    render: (m) => (
      <div className="max-w-xs text-xs text-slate-500">
        {m.reference_document && <p className="font-medium text-slate-600">{m.reference_document}</p>}
        {m.reason && (
          <p className="truncate" title={m.reason}>
            {m.reason}
          </p>
        )}
        {!m.reference_document && !m.reason && '—'}
      </div>
    ),
  },
  {
    key: 'user',
    header: 'Responsable',
    hideOnMobile: true,
    render: (m) => <span className="text-xs">{m.performed_by ?? '—'}</span>,
  },
];

export default function InventoryMovementsPage() {
  const [params, setParams] = useSearchParams();
  const productId = params.get('producto') ?? '';
  const type = (params.get('tipo') ?? '') as MovementType | '';
  const desde = params.get('desde') ?? '';
  const hasta = params.get('hasta') ?? '';
  const page = Number(params.get('pagina') ?? '1') || 1;

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('pagina' in changes)) next.delete('pagina');
    setParams(next, { replace: true });
  };

  const { data: products = [] } = useProductOptions();
  const movements = useMovements({
    product_id: productId ? Number(productId) : undefined,
    movement_type: type || undefined,
    fecha_inicio: desde || undefined,
    fecha_fin: hasta || undefined,
    page,
    per_page: PER_PAGE,
  });

  const hasFilters = !!(productId || type || desde || hasta);
  const invalidRange = !!(desde && hasta && hasta < desde);

  return (
    <>
      <PageHeader
        title="Movimientos de inventario"
        description="Todas las entradas, salidas y ajustes, con su lote, usuario y documento. Horas en hora de Colombia."
      />

      <DataTable
        data={movements.data?.data}
        columns={columns}
        rowKey={(m) => m.movement_id}
        loading={movements.isFetching}
        emptyMessage={
          invalidRange
            ? 'La fecha "hasta" es anterior a "desde"'
            : hasFilters
              ? 'No hay movimientos con estos filtros'
              : 'Todavía no se han registrado movimientos'
        }
        pagination={{
          page,
          pages: movements.data?.pages ?? 1,
          total: movements.data?.total ?? 0,
          onPageChange: (p) => update({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <div className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end">
            <SelectField
              label="Producto"
              value={productId}
              onChange={(v) => update({ producto: v || null })}
              placeholder="Todos los productos"
              options={products.map((p) => ({ value: p.id, label: p.name }))}
            />
            <SelectField
              label="Tipo"
              value={type}
              onChange={(v) => update({ tipo: v || null })}
              placeholder="Todos"
              options={TYPE_OPTIONS}
            />
            <FormField label="Desde" type="date" value={desde} onChange={(v) => update({ desde: v || null })} />
            <FormField
              label="Hasta"
              type="date"
              value={hasta}
              onChange={(v) => update({ hasta: v || null })}
              error={invalidRange ? 'Anterior a "desde"' : undefined}
            />
            {hasFilters && (
              <button type="button" className="btn-ghost" onClick={() => setParams({}, { replace: true })}>
                Limpiar
              </button>
            )}
          </div>
        }
      />
    </>
  );
}
