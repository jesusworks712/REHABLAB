import { AlertTriangle, Plus } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useSupplierList } from '@/hooks/usePurchasing';
import { permissions } from '@/lib/permissions';
import { RatingBadge } from '@/lib/purchasing';
import type { SupplierListItem } from '@/types';

export default function SupplierListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const activeParam = params.get('estado') ?? 'activos';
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

  const active = activeParam === 'activos' ? true : activeParam === 'inactivos' ? false : '';
  const suppliers = useSupplierList({ search: search || undefined, active, page });

  const columns: Column<SupplierListItem>[] = [
    { key: 'code', header: 'Código', sortValue: (s) => s.code, render: (s) => <span className="font-mono text-xs">{s.code}</span> },
    {
      key: 'company',
      header: 'Empresa',
      sortValue: (s) => s.business_name,
      render: (s) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{s.business_name}</p>
          <p className="text-xs text-slate-500">{[s.nit && `NIT ${s.nit}`, s.city].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    { key: 'contact', header: 'Contacto', sortValue: (s) => s.contact_name, render: (s) => s.contact_name ?? <span className="text-slate-400">—</span> },
    { key: 'phone', header: 'Teléfono', hideOnMobile: true, render: (s) => s.phone ?? <span className="text-slate-400">—</span> },
    {
      key: 'email',
      header: 'Correo',
      hideOnMobile: true,
      render: (s) =>
        s.email ? (
          <a href={`mailto:${s.email}`} onClick={(e) => e.stopPropagation()} className="text-primary-700 hover:underline">
            {s.email}
          </a>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    { key: 'products', header: 'Productos', align: 'center', sortValue: (s) => s.products_count, render: (s) => <span className="tabular-nums">{s.products_count}</span> },
    {
      key: 'rating',
      header: 'Calificación',
      sortValue: (s) => s.rating.score,
      render: (s) => (
        <div className="flex flex-col items-start gap-1">
          <RatingBadge rating={s.rating} />
          {s.open_incidents > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-warning-700">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              {s.open_incidents} {s.open_incidents === 1 ? 'incidente abierto' : 'incidentes abiertos'}
            </span>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Proveedores"
        description="Con quién se compra cada insumo, a qué precio y cómo ha cumplido"
        actions={
          permissions.editSuppliers(user?.role) && (
            <Link to="/suppliers/new" className="btn-primary">
              <Plus className="h-4 w-4" aria-hidden /> Nuevo proveedor
            </Link>
          )
        }
      />
      <DataTable
        data={suppliers.data?.data}
        columns={columns}
        rowKey={(s) => s.id}
        loading={suppliers.isFetching}
        onRowClick={(s) => navigate(`/suppliers/${s.id}`)}
        rowClassName={(s) => (s.is_active ? undefined : 'opacity-60')}
        emptyMessage={search ? 'Ningún proveedor coincide con la búsqueda' : 'Aún no hay proveedores registrados'}
        pagination={{
          page,
          pages: suppliers.data?.pages ?? 1,
          total: suppliers.data?.total ?? 0,
          onPageChange: (p) => update({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <>
            <div className="sm:w-80">
              <SearchInput value={search} onChange={(v) => update({ q: v || null })} placeholder="Empresa, contacto, código o NIT…" label="Buscar proveedores" />
            </div>
            <SelectField
              aria-label="Filtrar por estado"
              className="sm:w-44"
              value={activeParam}
              onChange={(v) => update({ estado: v === 'activos' ? null : v })}
              options={[
                { value: 'activos', label: 'Activos' },
                { value: 'inactivos', label: 'Inactivos' },
                { value: 'todos', label: 'Todos' },
              ]}
            />
          </>
        }
      />
    </>
  );
}
