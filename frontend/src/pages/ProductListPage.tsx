import { useState } from 'react';
import clsx from 'clsx';
import { Eye, Pencil, Plus, Zap } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import QuickEditModal from '@/components/products/QuickEditModal';
import Badge, { InvimaBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
import StatusBadge, { stockStatus } from '@/components/ui/StatusBadge';
import { useAuth } from '@/hooks/useAuth';
import { useProducts, useSections } from '@/hooks/useProducts';
import { formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import type { ProductListItem } from '@/types';

const PER_PAGE = 25;

export default function ProductListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = permissions.editProducts(user?.role);
  const canQuickEdit = permissions.quickEditProducts(user?.role);
  const [quickEdit, setQuickEdit] = useState<ProductListItem | null>(null);

  // Filtros en la URL: se conservan al volver desde el detalle
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const sectionId = params.get('seccion') ?? '';
  const page = Number(params.get('pagina') ?? '1') || 1;

  const updateParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const { data: sections = [] } = useSections();
  const products = useProducts({
    search: search || undefined,
    section_id: sectionId ? Number(sectionId) : undefined,
    page,
    per_page: PER_PAGE,
  });

  const columns: Column<ProductListItem>[] = [
    {
      key: 'name',
      header: 'Producto',
      sortValue: (p) => p.name,
      render: (p) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{p.name}</p>
          {(p.internal_code || p.presentation) && (
            <p className="text-xs text-slate-500">{[p.internal_code, p.presentation].filter(Boolean).join(' · ')}</p>
          )}
        </div>
      ),
    },
    { key: 'ref_code', header: 'Código de referencia', sortValue: (p) => p.skylab_code, render: (p) => p.skylab_code ?? '—' },
    { key: 'section', header: 'Sección', hideOnMobile: true, sortValue: (p) => p.section?.name ?? null, render: (p) => p.section?.name ?? '—' },
    {
      key: 'stock',
      header: 'Stock útil',
      align: 'right',
      sortValue: (p) => p.useful_stock,
      render: (p) => {
        // El mínimo se compara contra el stock útil (sin lotes vencidos ni que vencen en < 30 días)
        const status = stockStatus(p.useful_stock, p.stock_minimum);
        const differs = Math.abs(p.total_stock - p.useful_stock) > 1e-6;
        const unit = p.unit?.abbreviation;
        return (
          <div className="whitespace-nowrap leading-tight">
            <span className={clsx('font-semibold', status === 'critico' ? 'text-danger-700' : 'text-ink')}>{formatNumber(p.useful_stock)}</span>
            {unit && <span className="ml-1 text-xs text-muted">{unit}</span>}
            <p className="mt-0.5 text-xs text-muted">
              {p.stock_minimum > 0 ? `mín. ${formatNumber(p.stock_minimum)}` : 'sin mínimo'}
              {differs && (
                <span title="El resto vence en menos de 30 días o ya venció"> · {formatNumber(p.total_stock)} en total</span>
              )}
            </p>
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Estado',
      sortValue: (p) => ({ critico: 0, bajo: 1, sin_minimo: 2, optimo: 3 })[stockStatus(p.useful_stock, p.stock_minimum)],
      render: (p) => <StatusBadge status={stockStatus(p.useful_stock, p.stock_minimum)} />,
    },
    {
      // Vencimiento de los lotes físicos (no del INVIMA): qué productos necesitan atención
      key: 'lots',
      header: 'Lotes',
      hideOnMobile: true,
      sortValue: (p) => p.expired_lots * 1000 + p.expiring_lots_30d,
      render: (p) =>
        p.expired_lots === 0 && p.expiring_lots_30d === 0 ? (
          <span className="text-xs text-muted">Al día</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {p.expired_lots > 0 && (
              <Badge tone="expired" icon title="Lotes vencidos con existencias: es pérdida y deben descartarse">
                {p.expired_lots} {p.expired_lots === 1 ? 'vencido' : 'vencidos'}
              </Badge>
            )}
            {p.expiring_lots_30d > 0 && (
              <Badge tone="warning" icon title="Lotes que vencen en menos de 30 días">
                {p.expiring_lots_30d} por vencer
              </Badge>
            )}
          </div>
        ),
    },
    { key: 'invima', header: 'INVIMA', render: (p) => <InvimaBadge status={p.invima_status} expiry={p.invima_expiry_date} /> },
    {
      key: 'actions',
      header: 'Acciones',
      align: 'right',
      render: (p) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Link to={`/productos/${p.id}`} className="btn-ghost" title="Ver detalle">
            <Eye className="h-4 w-4" aria-hidden />
            <span className="sr-only">Ver {p.name}</span>
          </Link>
          {canQuickEdit && (
            <button type="button" className="btn-ghost" title="Edición rápida" onClick={() => setQuickEdit(p)}>
              <Zap className="h-4 w-4" aria-hidden />
              <span className="sr-only">Edición rápida {p.name}</span>
            </button>
          )}
          {canEdit && (
            <Link to={`/productos/${p.id}/editar`} className="btn-ghost" title="Editar completo">
              <Pencil className="h-4 w-4" aria-hidden />
              <span className="sr-only">Editar {p.name}</span>
            </Link>
          )}
        </div>
      ),
    },
  ];

  const hasFilters = !!(search || sectionId);

  return (
    <>
      <PageHeader
        title="Productos"
        description="Catálogo de reactivos e insumos del laboratorio"
        actions={
          canEdit && (
            <Link to="/productos/nuevo" className="btn-primary">
              <Plus className="h-4 w-4" aria-hidden />
              Nuevo producto
            </Link>
          )
        }
      />

      <DataTable
        data={products.data?.data}
        columns={columns}
        rowKey={(p) => p.id}
        loading={products.isFetching}
        onRowClick={(p) => navigate(`/productos/${p.id}`)}
        emptyMessage={
          products.isError
            ? 'No se pudieron cargar los productos'
            : hasFilters
              ? 'Ningún producto coincide con la búsqueda'
              : 'Aún no hay productos registrados'
        }
        pagination={{
          page,
          pages: products.data?.pages ?? 1,
          total: products.data?.total ?? 0,
          onPageChange: (p) => updateParams({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <>
            <div className="sm:w-80">
              <SearchInput
                value={search}
                onChange={(v) => updateParams({ q: v || null, pagina: null })}
                placeholder="Buscar por nombre o código…"
                label="Buscar productos"
              />
            </div>
            <SelectField
              aria-label="Filtrar por sección"
              className="sm:w-56"
              value={sectionId}
              onChange={(v) => updateParams({ seccion: v || null, pagina: null })}
              placeholder="Todas las secciones"
              options={sections.map((s) => ({ value: s.id, label: s.name }))}
            />
            {hasFilters && (
              <button type="button" className="btn-ghost text-sm" onClick={() => setParams({}, { replace: true })}>
                Limpiar filtros
              </button>
            )}
          </>
        }
      />

      <QuickEditModal product={quickEdit} onClose={() => setQuickEdit(null)} />
    </>
  );
}
