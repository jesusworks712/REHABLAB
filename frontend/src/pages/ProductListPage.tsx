import clsx from 'clsx';
import { AlertTriangle, Eye, Pencil, Plus, XCircle } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { InvimaBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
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
    { key: 'skylab', header: 'Código SKYLAB', sortValue: (p) => p.skylab_code, render: (p) => p.skylab_code ?? '—' },
    { key: 'section', header: 'Sección', hideOnMobile: true, sortValue: (p) => p.section?.name ?? null, render: (p) => p.section?.name ?? '—' },
    { key: 'unit', header: 'Unidad', hideOnMobile: true, render: (p) => p.unit?.abbreviation ?? '—' },
    {
      key: 'stock',
      header: 'Stock útil',
      align: 'right',
      sortValue: (p) => p.useful_stock,
      render: (p) => {
        // El mínimo se compara contra el stock útil (sin lotes vencidos ni que vencen en < 30 días)
        const low = p.stock_minimum > 0 && p.useful_stock < p.stock_minimum;
        const differs = Math.abs(p.total_stock - p.useful_stock) > 1e-6;
        return (
          <span
            className={clsx('whitespace-nowrap tabular-nums', low && 'font-semibold text-danger-700')}
            title={
              differs
                ? `${formatNumber(p.useful_stock)} útiles de ${formatNumber(p.total_stock)}: el resto vence en menos de 30 días o ya venció`
                : low
                  ? `Bajo el mínimo (${formatNumber(p.stock_minimum)})`
                  : undefined
            }
          >
            {formatNumber(p.useful_stock)}
            {differs && <span className="font-normal text-slate-500"> útiles de {formatNumber(p.total_stock)}</span>}
            {low && <span className="ml-1 text-xs font-normal">(mín. {formatNumber(p.stock_minimum)})</span>}
          </span>
        );
      },
    },
    {
      // Vencimiento de los lotes físicos (no del INVIMA): qué productos necesitan atención
      key: 'lot-status',
      header: 'Estado',
      align: 'center',
      sortValue: (p) => p.expired_lots * 1000 + p.expiring_lots_30d,
      render: (p) =>
        p.expired_lots === 0 && p.expiring_lots_30d === 0 ? null : (
          <span className="inline-flex items-center gap-1.5">
            {p.expired_lots > 0 && (
              <span title={`${p.expired_lots} ${p.expired_lots === 1 ? 'lote vencido' : 'lotes vencidos'} con existencias`}>
                <XCircle className="h-5 w-5 text-red-800" aria-hidden />
                <span className="sr-only">{p.expired_lots} lotes vencidos</span>
              </span>
            )}
            {p.expiring_lots_30d > 0 && (
              <span title={`${p.expiring_lots_30d} ${p.expiring_lots_30d === 1 ? 'lote vence' : 'lotes vencen'} en menos de 30 días`}>
                <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden />
                <span className="sr-only">{p.expiring_lots_30d} lotes por vencer en menos de 30 días</span>
              </span>
            )}
          </span>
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
          {canEdit && (
            <Link to={`/productos/${p.id}/editar`} className="btn-ghost" title="Editar">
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
                placeholder="Buscar por nombre, código o SKYLAB…"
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
    </>
  );
}
