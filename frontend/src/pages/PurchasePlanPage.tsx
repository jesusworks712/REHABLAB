import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Download, Pencil, ShoppingCart, Zap } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useSearchParams } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import MonthPicker, { currentMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { formatCOP, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { enterpriseService } from '@/services/enterpriseApi';
import type { PlanRow, PlanStatus } from '@/types';

import { SectionSelect } from './PortafolioPage';

const num = (v: number | null | undefined) => (v == null ? '—' : formatNumber(v));

const STATUS: Record<PlanStatus, { label: string; tone: BadgeTone }> = {
  comprar_urgente: { label: 'Comprar ya', tone: 'danger' },
  comprar: { label: 'Comprar', tone: 'warning' },
  suficiente: { label: 'Suficiente', tone: 'success' },
  sin_receta: { label: 'Sin receta', tone: 'neutral' },
  sin_rendimiento: { label: 'Sin rendimiento', tone: 'neutral' },
  sin_datos: { label: 'Sin datos', tone: 'neutral' },
  se_remite: { label: 'Se remite', tone: 'neutral' },
};

const FILTERS: { key: string; label: string; match: (s: PlanStatus) => boolean }[] = [
  { key: 'comprar', label: 'Por comprar', match: (s) => s === 'comprar' || s === 'comprar_urgente' },
  { key: 'pendientes', label: 'Falta configurar', match: (s) => s === 'sin_receta' || s === 'sin_rendimiento' },
  { key: 'todos', label: 'Todos', match: () => true },
];

/** Reactivo principal: se puede fijar entre los insumos obligatorios de la receta. */
function MainProduct({ row, editable }: { row: PlanRow; editable: boolean }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (id: number | null) => enterpriseService.updateCups(row.procedure_id, { main_product_id: id }),
    onSuccess: () => {
      toast.success(`Reactivo principal de ${row.cups} actualizado`);
      qc.invalidateQueries({ queryKey: ['enterprise', 'plan'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  if (!row.product_name) {
    return row.status === 'sin_receta' ? (
      <Link to={`/procedimientos/${row.procedure_id}/receta`} className="text-xs font-medium text-primary-700 hover:underline">
        Crear receta
      </Link>
    ) : (
      <span className="text-muted">—</span>
    );
  }
  if (!editable || row.recipe_products.length < 2) {
    return (
      <span>
        {row.product_name}
        {row.status === 'sin_rendimiento' && <span className="block text-xs text-warning-600">Falta rendimiento del reactivo</span>}
        {row.main_auto && row.recipe_products.length > 1 && row.status !== 'sin_rendimiento' && <span className="block text-xs text-muted">elegido por costo</span>}
      </span>
    );
  }
  return (
    <select
      className="input w-56 py-1 text-xs"
      value={row.main_auto ? '' : String(row.product_id)}
      disabled={save.isPending}
      aria-label={`Reactivo principal de ${row.cups}`}
      onChange={(e) => save.mutate(e.target.value ? Number(e.target.value) : null)}
    >
      <option value="">Automático ({row.product_name})</option>
      {row.recipe_products.map((p) => (
        <option key={p.product_id} value={p.product_id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

/**
 * Plan de compras por examen (la hoja «DRA PILAR»): pruebas proyectadas + controles frente a las
 * pruebas que alcanzan con el stock útil y lo ya pedido del reactivo principal. El pedido real se
 * genera por reactivo en «Pedido sugerido».
 */
export default function PurchasePlanPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const period = params.get('periodo') ?? currentMonth();
  const [section, setSection] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('comprar');
  const editable = permissions.settings(user?.role);
  const canOrder = permissions.editOrders(user?.role);

  const data = useQuery({
    queryKey: ['enterprise', 'plan', period, section],
    queryFn: async () => (await enterpriseService.plan(period, section ? Number(section) : undefined)).data,
  });
  const d = data.data;
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const f = FILTERS.find((x) => x.key === filter) ?? FILTERS[2];
    return (d?.rows ?? []).filter((r) => f.match(r.status) && (!q || `${r.cups} ${r.name} ${r.product_name ?? ''}`.toLowerCase().includes(q)));
  }, [d, search, filter]);

  const exportXlsx = async () => {
    try {
      await enterpriseService.planXlsx(period, section ? Number(section) : undefined);
    } catch (e) {
      toast.error(await blobErrorMessage(e, 'No se pudo descargar el Excel'));
    }
  };

  const s = d?.summary;
  const counts: Record<string, number> = s
    ? { comprar: s.urgent + s.to_buy, pendientes: s.no_recipe + s.no_yield, todos: s.exams }
    : {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Plan de compras por examen"
        description={
          d
            ? `Pruebas proyectadas (promedio de ${d.parameters.base_months} meses + ${d.parameters.safety_percent} %, para ${d.parameters.coverage_days} días) más controles, frente al stock útil del reactivo principal, lo que tienen los bacteriólogos (Kardex) y lo ya pedido. Kits redondeados al más cercano.`
            : 'Pruebas proyectadas más controles, frente al stock útil, lo que tienen los bacteriólogos y lo ya pedido.'
        }
        actions={
          <>
            <button type="button" className="btn-secondary" onClick={exportXlsx} disabled={!d?.rows.length}>
              <Download className="h-4 w-4" aria-hidden /> Exportar Excel
            </button>
            {canOrder && (
              <Link to={`/pedidos/sugerido?periodo=${period}`} className="btn-primary">
                <ShoppingCart className="h-4 w-4" aria-hidden /> Generar pedido
              </Link>
            )}
          </>
        }
      />
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <MonthPicker label="Mes destino (pedido para)" value={period} onChange={(v) => setParams({ periodo: v })} />
        <SectionSelect value={section} onChange={setSection} />
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar examen o reactivo…" />
        <Link to={`/produccion/portafolio?periodo=${period}`} className="ml-auto text-sm font-medium text-primary-700 hover:underline">
          Ver PORTAFOLIO
        </Link>
      </div>

      {data.isLoading ? (
        <PageSkeleton label="Calculando el plan de compras…" />
      ) : data.isError ? (
        <p className="card p-5 text-sm text-danger-700">{getErrorMessage(data.error)}</p>
      ) : (
        d &&
        s && (
          <>
            <section aria-label="Resumen" className="card grid gap-px overflow-hidden bg-slate-100 sm:grid-cols-2 xl:grid-cols-4">
              {[
                { label: 'Comprar ya', value: s.urgent, detail: 'alcanzan para menos de 15 días', tone: s.urgent ? 'text-danger-700' : 'text-success-700' },
                { label: 'Comprar este mes', value: s.to_buy, detail: 'no alcanzan para el mes', tone: s.to_buy ? 'text-warning-700' : 'text-success-700' },
                { label: 'Falta configurar', value: s.no_recipe + s.no_yield, detail: `${s.no_recipe} sin receta, ${s.no_yield} sin rendimiento`, tone: 'text-ink' },
                { label: 'Compra estimada', value: formatCOP(s.purchase_value), detail: `${s.reagents_to_buy} reactivos, sin repetir los compartidos`, tone: 'text-ink' },
              ].map((c) => (
                <div key={c.label} className="bg-white px-5 py-4">
                  <p className="text-sm text-muted">{c.label}</p>
                  <p className={clsx('mt-1 text-2xl font-bold leading-tight tabular-nums', c.tone)}>{typeof c.value === 'number' ? formatNumber(c.value) : c.value}</p>
                  <p className="mt-1 text-xs text-muted">{c.detail}</p>
                </div>
              ))}
            </section>

            <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por estado">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                  className={clsx(
                    'rounded-full border px-3 py-1 text-sm transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    filter === f.key ? 'border-accent bg-primary-50 font-medium text-primary-700' : 'border-line bg-white text-slate-600 hover:bg-slate-50',
                  )}
                >
                  {f.label} <span className="tabular-nums">({formatNumber(counts[f.key] ?? 0)})</span>
                </button>
              ))}
            </div>

            <div className="card relative overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="px-3 py-2">Examen</th>
                    <th className="px-3 py-2 text-right">Proyectadas</th>
                    <th className="px-3 py-2 text-right">Controles</th>
                    <th className="px-3 py-2 text-right">Total pruebas</th>
                    <th className="px-3 py-2">Reactivo principal</th>
                    <th className="px-3 py-2 text-right">Pruebas por kit</th>
                    <th className="px-3 py-2 text-right">En stock</th>
                    <th className="px-3 py-2 text-right">Ya pedidas</th>
                    <th className="px-3 py-2 text-right">Cobertura</th>
                    <th className="px-3 py-2 text-right">Kits a comprar</th>
                    <th className="px-3 py-2 text-right">Valor</th>
                    <th className="px-3 py-2">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={12} className="px-3 py-8 text-center text-muted">
                        {filter === 'comprar' ? 'Ningún examen necesita compra para este mes.' : 'No hay exámenes con este filtro.'}
                      </td>
                    </tr>
                  )}
                  {rows.map((r) => (
                    <tr key={r.procedure_id} className={clsx('border-t border-slate-100', r.status === 'comprar_urgente' && 'bg-danger-50/50')}>
                      <td className="max-w-xs px-3 py-2">
                        <span className="font-mono text-xs text-muted">{r.cups}</span> <span className="line-clamp-2">{r.name}</span>
                        {r.shared_with.length > 0 && (
                          <span className="block text-xs text-muted" title={r.shared_with.join(', ')}>
                            Reactivo compartido con {r.shared_with.length} examen{r.shared_with.length > 1 ? 'es' : ''}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{num(r.projected_tests)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{num(r.controls)}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{num(r.total_tests)}</td>
                      <td className="px-3 py-2">
                        <MainProduct row={r} editable={editable} />
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{num(r.tests_per_kit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {num(r.stock_tests)}
                        {r.stock_kits != null && <span className="block text-xs text-muted">{num(r.stock_kits)} kits</span>}
                        {!!r.holders_tests && (
                          <span className="block text-xs text-muted" title="Según el Kardex de los bacteriólogos; ya incluido">
                            {num(r.holders_tests)} con bacteriólogos
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{num(r.pending_tests)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.coverage_days == null ? '—' : `${formatNumber(r.coverage_days)} días`}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{r.kits_to_buy ? formatNumber(r.kits_to_buy) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.purchase_value ? formatCOP(r.purchase_value) : '—'}</td>
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-1.5">
                          <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                          {editable && (r.status === 'sin_receta' || r.status === 'sin_rendimiento') && (
                            <Link
                              to={`/procedimientos/${r.procedure_id}/receta`}
                              className="inline-flex items-center gap-0.5 rounded bg-warning-50 px-1.5 py-0.5 text-xs font-medium text-warning-700 hover:bg-warning-100"
                              title={r.status === 'sin_receta' ? 'Crear receta' : 'Configurar rendimiento'}
                            >
                              <Zap className="h-3 w-3" aria-hidden />
                              {r.status === 'sin_receta' ? 'Receta' : 'Configurar'}
                            </Link>
                          )}
                          {editable && r.product_name && (r.status === 'comprar' || r.status === 'comprar_urgente' || r.status === 'suficiente') && (
                            <Link
                              to={`/procedimientos/${r.procedure_id}/receta`}
                              className="inline-flex items-center rounded p-0.5 text-muted hover:text-primary-700"
                              title="Editar receta"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden />
                            </Link>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {d.by_reagent.length > 0 && (
              <section className="card p-4" aria-labelledby="reagents-title">
                <h2 id="reagents-title" className="font-semibold text-ink">
                  Por reactivo
                </h2>
                <p className="mb-3 text-xs text-muted">Demanda sumada de todos los exámenes que usan cada reactivo; el stock se cuenta una sola vez.</p>
                <div className="relative overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="text-left">
                        <th className="px-3 py-2">Reactivo</th>
                        <th className="px-3 py-2">Exámenes</th>
                        <th className="px-3 py-2 text-right">Demanda del mes</th>
                        <th className="px-3 py-2 text-right">Stock útil</th>
                        <th className="px-3 py-2 text-right" title="Según su Kardex">Con bacteriólogos</th>
                        <th className="px-3 py-2 text-right">Ya pedido</th>
                        <th className="px-3 py-2 text-right">Presentaciones</th>
                        <th className="px-3 py-2 text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.by_reagent.map((x) => (
                        <tr key={x.product_id} className="border-t border-slate-100">
                          <td className="px-3 py-2">
                            <Link to={`/productos/${x.product_id}`} className="text-primary-700 hover:underline">
                              {x.product_name}
                            </Link>
                          </td>
                          <td className="px-3 py-2 font-mono text-xs text-muted">{x.exams.join(', ')}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatNumber(x.demand)} {x.unit ?? ''}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatNumber(x.useful_stock)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatNumber(x.holders_stock)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatNumber(x.pending)}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">{x.kits_to_buy ? formatNumber(x.kits_to_buy) : '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{x.purchase_value ? formatCOP(x.purchase_value) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )
      )}
    </div>
  );
}
