import { AlertTriangle, Pencil, Plus, Zap } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import { useAuth } from '@/hooks/useAuth';
import { useProcedures } from '@/hooks/useProcedures';
import { formatCOP } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import type { ProcedureListItem } from '@/types';

const baseColumns: Column<ProcedureListItem>[] = [
  {
    key: 'cups',
    header: 'Código CUPS',
    sortValue: (p) => p.cups_code,
    render: (p) => <span className="font-mono text-xs font-medium text-slate-900">{p.cups_code}</span>,
  },
  {
    key: 'name',
    header: 'Procedimiento',
    sortValue: (p) => p.name,
    render: (p) => (
      <div className="min-w-[12rem]">
        <p className="font-medium text-slate-900">{p.name}</p>
        {p.estimated_minutes && <p className="text-xs text-slate-500">{p.estimated_minutes} min estimados</p>}
      </div>
    ),
  },
  { key: 'section', header: 'Sección', hideOnMobile: true, sortValue: (p) => p.section?.name ?? null, render: (p) => p.section?.name ?? '—' },
  {
    key: 'cost',
    header: 'Costo estimado',
    align: 'right',
    sortValue: (p) => p.estimated_cost,
    render: (p) => <span className="tabular-nums">{p.estimated_cost > 0 ? formatCOP(p.estimated_cost) : '—'}</span>,
  },
  {
    key: 'items',
    header: 'Insumos',
    align: 'center',
    sortValue: (p) => p.recipe_items,
    render: (p) =>
      p.recipe_items > 0 ? (
        <span className="tabular-nums">{p.recipe_items}</span>
      ) : (
        <Badge tone="warning" icon>
          Sin receta
        </Badge>
      ),
  },
];

function recipeActionColumn(editable: boolean): Column<ProcedureListItem> {
  return {
    key: 'recipe',
    header: '',
    align: 'right',
    render: (p) =>
      editable ? (
        p.recipe_items > 0 ? (
          <Link
            to={`/procedimientos/${p.id}/receta`}
            className="btn-ghost gap-1 px-2 py-1 text-xs"
            onClick={(e) => e.stopPropagation()}
            title="Editar receta"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden /> Receta
          </Link>
        ) : (
          <Link
            to={`/procedimientos/${p.id}/receta`}
            className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20 hover:bg-amber-100 transition-colors"
            onClick={(e) => e.stopPropagation()}
            title="Crear receta"
          >
            <Zap className="h-3.5 w-3.5" aria-hidden /> Crear receta
          </Link>
        )
      ) : null,
  };
}

export default function ProcedureListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const page = Number(params.get('pagina') ?? '1') || 1;

  const canEditRecipes = permissions.editRecipes(user?.role);
  const columns: Column<ProcedureListItem>[] = canEditRecipes
    ? [...baseColumns, recipeActionColumn(true)]
    : baseColumns;

  const procedures = useProcedures({ search: search || undefined, page, per_page: 25 });

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const sinReceta = (procedures.data?.data ?? []).filter((p) => p.recipe_items === 0).length;
  const totalSinReceta = (procedures.data as (typeof procedures.data & { total_without_recipe?: number }) | undefined)?.total_without_recipe ?? sinReceta;
  const showBanner = canEditRecipes && totalSinReceta > 0;

  return (
    <>
      <PageHeader
        title="Procedimientos"
        description="Exámenes CUPS con su receta de insumos y costo estimado por examen"
        actions={
          permissions.editCosting(user?.role) && (
            <Link to="/procedimientos/nuevo" className="btn-primary">
              <Plus className="h-4 w-4" aria-hidden /> Nuevo procedimiento
            </Link>
          )
        }
      />
      {showBanner && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden />
          <div>
            <p className="text-sm font-semibold text-amber-900">
              {totalSinReceta} exámenes no tienen receta de consumo
            </p>
            <p className="mt-1 text-sm text-amber-800">
              Sin receta el sistema no puede calcular el costo real del examen, ni incluirlo en el plan de compras,
              ni en la estadística de pedido, ni en la conciliación mensual.
              Haz clic en <strong>«Crear receta»</strong> en cada examen para configurar qué insumos y cuánto usa.
            </p>
          </div>
        </div>
      )}
      <DataTable
        data={procedures.data?.data}
        columns={columns}
        rowKey={(p) => p.id}
        loading={procedures.isFetching}
        onRowClick={(p) => navigate(`/procedimientos/${p.id}`)}
        emptyMessage={search ? 'Ningún procedimiento coincide con la búsqueda' : 'Aún no hay procedimientos registrados'}
        pagination={{
          page,
          pages: procedures.data?.pages ?? 1,
          total: procedures.data?.total ?? 0,
          onPageChange: (p) => update({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <div className="sm:w-80">
            <SearchInput
              value={search}
              onChange={(v) => update({ q: v || null, pagina: null })}
              placeholder="Buscar por código CUPS o nombre…"
              label="Buscar procedimientos"
            />
          </div>
        }
      />
    </>
  );
}
