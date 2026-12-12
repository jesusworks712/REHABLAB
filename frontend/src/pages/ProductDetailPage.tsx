import { useState } from 'react';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import { AlertTriangle, ArrowLeft, History, MinusCircle, Pencil, PackagePlus, Snowflake, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams } from 'react-router-dom';

import LotEntryModal from '@/components/inventory/LotEntryModal';
import { IncidentModal } from '@/components/suppliers/SupplierModals';
import MovementModal from '@/components/inventory/MovementModal';
import Badge, { ExpiryBadge, InvimaBadge, LotStatusBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import { useAuth } from '@/hooks/useAuth';
import { useKardex } from '@/hooks/useInventory';
import { useLots } from '@/hooks/useLots';
import { useDeleteProduct, useProduct, useProductRecipes } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { expiryLevel, formatCOP, formatDate, formatDateTime, formatNumber } from '@/lib/format';
import type { ExpiryLevel } from '@/lib/format';
import { MovementTypeBadge, signedQuantity } from '@/lib/movements';
import { canAuditCategory, permissions } from '@/lib/permissions';
import type { KardexEntry, Lot, ProductDetail, ProductRecipeUsage } from '@/types';
import { PageSkeleton } from '@/components/ui/Skeleton';

type Tab = 'lotes' | 'kardex' | 'recetas';

function InfoItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium text-slate-600">{label}</dt>
      <dd className="mt-1 text-sm text-slate-800">{children}</dd>
    </div>
  );
}

// Borde completo y fondo tenue del color del semáforo (no una barra de color en un solo lado)
const levelSurface: Record<ExpiryLevel, string> = {
  ok: 'border-success-500/30 bg-success-50/60',
  warning: 'border-warning-500/40 bg-warning-50/70',
  critical: 'border-danger-500/30 bg-danger-50/70',
  expired: 'border-red-800/40 bg-red-50',
};

/** Vencimiento de los LOTES físicos (pérdida económica). El INVIMA se muestra aparte. */
function LotExpiryStatus({ product }: { product: ProductDetail }) {
  const { stock } = product;
  const date = stock.nearest_lot_expiry;
  const level = date ? expiryLevel(date) : null;
  return (
    <section
      aria-labelledby="estado-producto"
      className={clsx('rounded-xl border p-5 shadow-card lg:col-span-3', level ? levelSurface[level] : 'border-line bg-white')}
    >
      <h2 id="estado-producto" className="text-base font-semibold text-slate-900">
        Estado del producto
      </h2>
      <p className="mt-0.5 text-xs text-slate-500">
        Vencimiento de los lotes en bodega: si se vencen, es plata que se pierde. El registro INVIMA (más abajo) es aparte:
        define si el producto se puede seguir usando legalmente.
      </p>
      <dl className="mt-4 grid gap-4 sm:grid-cols-3">
        <InfoItem label="Lote más próximo a vencer">
          {date ? (
            <span className="flex flex-wrap items-center gap-2">
              <span>
                {formatDate(date)}
                {stock.nearest_lot_number && <span className="text-slate-500"> · lote {stock.nearest_lot_number}</span>}
              </span>
              <ExpiryBadge date={date} />
            </span>
          ) : (
            'Sin lotes con existencias'
          )}
        </InfoItem>
        <InfoItem label="Valor en riesgo (vence en 90 días o menos)">
          <span className={clsx('text-lg font-semibold tabular-nums', stock.value_at_risk > 0 ? 'text-danger-700' : 'text-slate-900')}>
            {formatCOP(stock.value_at_risk)}
          </span>
          {stock.value_at_risk > 0 && <span className="block text-xs text-slate-500">Priorizar el uso de esos lotes (FEFO)</span>}
        </InfoItem>
        <InfoItem label="Lotes vencidos sin descartar">
          {stock.expired_value > 0 ? (
            <>
              <span className="text-lg font-semibold tabular-nums text-red-800">{formatCOP(stock.expired_value)}</span>
              <span className="block text-xs text-slate-500">Pérdida: descartarlos y registrar la baja</span>
            </>
          ) : (
            'Ninguno'
          )}
        </InfoItem>
      </dl>
    </section>
  );
}

function ProductInfo({ product }: { product: ProductDetail }) {
  const { stock } = product;
  const unit = product.unit?.abbreviation ?? '';
  // El mínimo se compara contra el stock útil (sin lotes vencidos ni que vencen en < 30 días)
  const low = product.stock_minimum > 0 && stock.useful_stock < product.stock_minimum;
  const differs = Math.abs(stock.total_stock - stock.useful_stock) > 1e-6;
  const temp =
    product.storage_temperature_min != null || product.storage_temperature_max != null
      ? `${product.storage_temperature_min ?? '—'} a ${product.storage_temperature_max ?? '—'} °C`
      : null;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <LotExpiryStatus product={product} />
      <div className="card p-5 lg:col-span-1">
        <p className="text-sm font-medium text-slate-500">Stock actual</p>
        <p className={clsx('mt-1 text-3xl font-semibold tabular-nums', low ? 'text-danger-700' : 'text-slate-900')}>
          {formatNumber(stock.total_stock)} <span className="text-base font-normal text-slate-500">{unit}</span>
        </p>
        {differs && (
          <p className="mt-1 text-sm text-slate-600">
            <span className="font-semibold tabular-nums">{formatNumber(stock.useful_stock)}</span> útiles: el resto vence en menos de 30
            días
          </p>
        )}
        {low && (
          <div className="mt-2">
            <Badge tone="danger" icon>
              Bajo el mínimo
            </Badge>
          </div>
        )}
        <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4">
          <InfoItem label="Mínimo / máximo">
            {formatNumber(product.stock_minimum)} / {product.stock_maximum != null ? formatNumber(product.stock_maximum) : '—'}
          </InfoItem>
          <InfoItem label="Lotes activos">{stock.active_lots}</InfoItem>
          <InfoItem label="Costo promedio">{stock.weighted_avg_cost ? formatCOP(stock.weighted_avg_cost) : '—'}</InfoItem>
        </dl>
      </div>

      <dl className="card grid gap-4 p-5 sm:grid-cols-2 lg:col-span-2 lg:grid-cols-3">
        <InfoItem label="Código de referencia">{product.skylab_code ?? '—'}</InfoItem>
        <InfoItem label="Código interno">{product.internal_code ?? '—'}</InfoItem>
        <InfoItem label="Sección">{product.section?.name ?? '—'}</InfoItem>
        <InfoItem label="Unidad">{product.unit ? `${product.unit.name} (${product.unit.abbreviation})` : '—'}</InfoItem>
        <InfoItem label="Presentación">{product.presentation ?? '—'}</InfoItem>
        <InfoItem label="Marca">{product.brand ?? '—'}</InfoItem>
        <InfoItem label="Registro INVIMA">{product.invima_registry ?? '—'}</InfoItem>
        <InfoItem label="Vence registro INVIMA">
          <span className="flex flex-wrap items-center gap-2">
            {formatDate(product.invima_expiry_date)}
            <InvimaBadge status={product.invima_status} expiry={product.invima_expiry_date} />
          </span>
        </InfoItem>
        <InfoItem label="Almacenamiento">
          <span className="flex items-center gap-1">
            {product.requires_refrigeration && <Snowflake className="h-4 w-4 text-primary-500" aria-label="Refrigerado" />}
            {temp ?? (product.requires_refrigeration ? 'Refrigerado' : 'Temperatura ambiente')}
          </span>
        </InfoItem>
      </dl>
    </div>
  );
}

function LotsTab({ product }: { product: ProductDetail }) {
  const { user } = useAuth();
  const canReport = permissions.reportIncidents(user?.role);
  const [incidentLot, setIncidentLot] = useState<Lot | null>(null);
  const [includeAll, setIncludeAll] = useState(false);
  const lots = useLots(product.id, includeAll);
  const unit = product.unit?.abbreviation ?? '';

  const columns: Column<Lot>[] = [
    {
      key: 'lot',
      header: 'Lote',
      render: (l) => (
        <div>
          <p className="font-medium text-slate-900">{l.lot_number}</p>
          {l.invoice_number && <p className="text-xs text-slate-500">Factura {l.invoice_number}</p>}
        </div>
      ),
    },
    { key: 'supplier', header: 'Proveedor', hideOnMobile: true, render: (l) => l.supplier?.trade_name || l.supplier?.business_name || '—' },
    { key: 'warehouse', header: 'Bodega', hideOnMobile: true, render: (l) => l.warehouse?.name ?? '—' },
    {
      key: 'qty',
      header: 'Disponible',
      align: 'right',
      sortValue: (l) => l.current_quantity,
      render: (l) => (
        <span className="tabular-nums">
          {formatNumber(l.current_quantity)} <span className="text-xs text-slate-500">/ {formatNumber(l.initial_quantity)} {unit}</span>
        </span>
      ),
    },
    { key: 'cost', header: 'Costo unit.', align: 'right', hideOnMobile: true, render: (l) => formatCOP(l.unit_cost) },
    { key: 'expiry', header: 'Vencimiento', sortValue: (l) => l.expiry_date, render: (l) => formatDate(l.expiry_date) },
    {
      key: 'semaforo',
      header: 'Semáforo',
      render: (l) => (l.status === 'disponible' || l.status === 'cuarentena' ? <ExpiryBadge date={l.expiry_date} /> : <LotStatusBadge status={l.status} />),
    },
    ...(canReport
      ? [
          {
            key: 'incident',
            header: '',
            align: 'right' as const,
            render: (l: Lot) =>
              l.supplier && (
                <button
                  type="button"
                  className="btn-ghost px-2 text-xs"
                  title="Reportar un problema con este lote al proveedor"
                  onClick={() => setIncidentLot(l)}
                >
                  <AlertTriangle className="h-4 w-4" aria-hidden /> Incidente
                </button>
              ),
          },
        ]
      : []),
  ];

  return (
    <>
    <DataTable
      data={lots.data}
      columns={columns}
      rowKey={(l) => l.id}
      loading={lots.isLoading}
      emptyMessage={includeAll ? 'Este producto no tiene lotes registrados' : 'No hay lotes con existencias. Usa "Registrar entrada" para ingresar uno.'}
      toolbar={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-500">Ordenados por vencimiento: el primero de la lista es el que se debe usar primero (FEFO).</p>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
              checked={includeAll}
              onChange={(e) => setIncludeAll(e.target.checked)}
            />
            Incluir vencidos y agotados
          </label>
        </div>
      }
    />
    {incidentLot?.supplier && (
      <IncidentModal
        open
        onClose={() => setIncidentLot(null)}
        supplierId={incidentLot.supplier.id}
        supplierName={incidentLot.supplier.business_name}
        lot={{ id: incidentLot.id, lot_number: incidentLot.lot_number }}
      />
    )}
    </>
  );
}

function KardexTab({ productId }: { productId: number }) {
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [page, setPage] = useState(1);
  const kardex = useKardex(productId, { fecha_inicio: desde || undefined, fecha_fin: hasta || undefined, page, per_page: 20 });

  const columns: Column<KardexEntry>[] = [
    { key: 'date', header: 'Fecha', render: (m) => <span className="whitespace-nowrap">{formatDateTime(m.movement_date)}</span> },
    { key: 'type', header: 'Tipo', render: (m) => <MovementTypeBadge type={m.movement_type} /> },
    { key: 'lot', header: 'Lote', render: (m) => m.lot_number },
    { key: 'qty', header: 'Cantidad', align: 'right', render: (m) => signedQuantity(m) },
    { key: 'value', header: 'Valor', align: 'right', hideOnMobile: true, render: (m) => formatCOP(m.total_value) },
    {
      key: 'detail',
      header: 'Detalle',
      hideOnMobile: true,
      render: (m) => (
        <div className="max-w-xs text-xs text-slate-500">
          {m.reference_document && <p>Doc.: {m.reference_document}</p>}
          {m.reason && <p className="truncate" title={m.reason}>{m.reason}</p>}
        </div>
      ),
    },
    { key: 'user', header: 'Usuario', hideOnMobile: true, render: (m) => m.performed_by ?? '—' },
  ];

  return (
    <DataTable
      data={kardex.data?.data}
      columns={columns}
      rowKey={(m) => m.movement_id}
      loading={kardex.isFetching}
      emptyMessage="No hay movimientos en el periodo"
      pagination={{ page, pages: kardex.data?.pages ?? 1, total: kardex.data?.total ?? 0, onPageChange: setPage }}
      toolbar={
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Desde" type="date" value={desde} onChange={(v) => { setDesde(v); setPage(1); }} />
          <FormField label="Hasta" type="date" value={hasta} onChange={(v) => { setHasta(v); setPage(1); }} />
        </div>
      }
    />
  );
}

function RecipesTab({ productId }: { productId: number }) {
  const recipes = useProductRecipes(productId);
  const columns: Column<ProductRecipeUsage>[] = [
    { key: 'cups', header: 'Código CUPS', sortValue: (r) => r.cups_code, render: (r) => <span className="font-mono text-xs">{r.cups_code}</span> },
    { key: 'name', header: 'Examen', sortValue: (r) => r.procedure_name, render: (r) => r.procedure_name },
    {
      key: 'qty',
      header: 'Consumo por examen',
      align: 'right',
      render: (r) => `${formatNumber(r.quantity_per_test)} ${r.unit_abbreviation ?? ''}`,
    },
    { key: 'req', header: 'Tipo', render: (r) => <Badge tone={r.is_required ? 'info' : 'neutral'}>{r.is_required ? 'Obligatorio' : 'Opcional'}</Badge> },
  ];
  return (
    <DataTable
      data={recipes.data}
      columns={columns}
      rowKey={(r) => r.recipe_id}
      loading={recipes.isLoading}
      emptyMessage="Ningún examen usa este producto en su receta todavía (se configura en la Fase 2: Costeo)"
    />
  );
}

export default function ProductDetailPage() {
  const { id } = useParams();
  const productId = Number(id);
  const navigate = useNavigate();
  const { user } = useAuth();
  const product = useProduct(productId);
  const deleteProduct = useDeleteProduct();

  const [tab, setTab] = useState<Tab>('lotes');
  const [entryOpen, setEntryOpen] = useState(false);
  const [movementOpen, setMovementOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (product.isLoading) {
    return (
      <PageSkeleton label="Cargando producto…" />
    );
  }
  if (product.isError || !product.data) {
    return (
      <div className="py-20 text-center text-slate-600">
        No se encontró el producto.{' '}
        <Link to="/productos" className="text-primary-700 hover:underline">
          Volver a productos
        </Link>
      </div>
    );
  }

  const p = product.data;
  const role = user?.role;

  const handleDelete = async () => {
    try {
      await deleteProduct.mutateAsync(p.id);
      toast.success('Producto eliminado');
      navigate('/productos', { replace: true });
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo eliminar el producto'));
      setDeleteOpen(false);
    }
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'lotes', label: 'Lotes activos' },
    { id: 'kardex', label: 'Kardex (movimientos)' },
    { id: 'recetas', label: 'Recetas donde se usa' },
  ];

  return (
    <>
      <Link to="/productos" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Productos
      </Link>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-slate-900">{p.name}</h1>
            {!p.is_active && <Badge>Inactivo</Badge>}
            {p.is_reagent && <Badge tone="info">Reactivo</Badge>}
          </div>
          {p.generic_name && <p className="mt-1 text-sm text-slate-500">{p.generic_name}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {canAuditCategory(role, 'inventario') && (
            <Link to={`/admin/audit?entity_type=product&entity_id=${p.id}&label=${encodeURIComponent(p.name)}`} className="btn-ghost">
              <History className="h-4 w-4" aria-hidden /> Ver historial de cambios
            </Link>
          )}
        {p.is_active && (
          <>
            {permissions.registerLots(role) && (
              <button type="button" className="btn-primary" onClick={() => setEntryOpen(true)}>
                <PackagePlus className="h-4 w-4" aria-hidden /> Registrar entrada
              </button>
            )}
            {permissions.registerExits(role) && (
              <button type="button" className="btn-secondary" onClick={() => setMovementOpen(true)} disabled={p.stock.total_stock <= 0}>
                <MinusCircle className="h-4 w-4" aria-hidden /> Registrar salida
              </button>
            )}
            {permissions.editProducts(role) && (
              <Link to={`/productos/${p.id}/editar`} className="btn-secondary">
                <Pencil className="h-4 w-4" aria-hidden /> Editar
              </Link>
            )}
            {permissions.deleteProducts(role) && (
              <button type="button" className="btn-ghost text-danger-700 hover:bg-danger-50 hover:text-danger-700" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="h-4 w-4" aria-hidden /> Eliminar
              </button>
            )}
          </>
        )}
        </div>
      </div>

      <ProductInfo product={p} />

      <div className="mt-8">
        <div role="tablist" aria-label="Información del producto" className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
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
          {tab === 'lotes' && <LotsTab product={p} />}
          {tab === 'kardex' && <KardexTab productId={p.id} />}
          {tab === 'recetas' && <RecipesTab productId={p.id} />}
        </div>
      </div>

      <LotEntryModal open={entryOpen} onClose={() => setEntryOpen(false)} product={p} />
      <MovementModal
        open={movementOpen}
        onClose={() => setMovementOpen(false)}
        product={p}
        allowAdjustments={permissions.registerAdjustments(role)}
      />
      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        busy={deleteProduct.isPending}
        size="sm"
        title="¿Eliminar este producto?"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setDeleteOpen(false)} disabled={deleteProduct.isPending}>
              Cancelar
            </button>
            <button type="button" className="btn-danger" onClick={handleDelete} disabled={deleteProduct.isPending}>
              {deleteProduct.isPending ? 'Eliminando…' : 'Sí, eliminar'}
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          <strong>{p.name}</strong> dejará de aparecer en el catálogo. Su historial de lotes y movimientos se conserva para auditorías.
          Solo se puede eliminar si no tiene lotes con existencias.
        </p>
      </Modal>
    </>
  );
}
