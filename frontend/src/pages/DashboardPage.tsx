import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Boxes,
  Calculator,
  CheckCircle2,
  Eye,
  FileBarChart,
  FileText,
  FlaskConical,
  Package,
  Plus,
  ScrollText,
  ShoppingCart,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

import ChartFrame from '@/components/charts/ChartFrame';
import MonthlyTrendChart, { MonthlyTrendTable } from '@/components/charts/MonthlyTrendChart';
import ProfitByContractChart, { ProfitByContractTable } from '@/components/charts/ProfitByContractChart';
import TopProceduresPanel from '@/components/dashboard/TopProceduresPanel';
import AttentionStrip from '@/components/dashboard/AttentionStrip';
import type { AttentionItem } from '@/components/dashboard/AttentionStrip';
import ExpiryTimeline from '@/components/dashboard/ExpiryTimeline';
import ActionMenu from '@/components/ui/ActionMenu';
import AlertCard from '@/components/ui/AlertCard';
import { ExpiryBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import QuickAccessCard from '@/components/ui/QuickAccessCard';
import { Skeleton } from '@/components/ui/Skeleton';
import { TrendIndicator } from '@/components/ui/StatCard';
import type { StatTrend } from '@/components/ui/StatCard';
import StatusBadge, { stockStatus } from '@/components/ui/StatusBadge';
import type { StockStatus } from '@/components/ui/StatusBadge';
import { useAlerts, useDashboardOverview } from '@/hooks/useAlerts';
import { useAuth } from '@/hooks/useAuth';
import { useCurrentStock } from '@/hooks/useInventory';
import { useProducts } from '@/hooks/useProducts';
import { formatCOP, formatDate, formatNumber, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import type { Alert, Comparison, CurrentStock, ExpiringLot, LossProcedure, ProductListItem } from '@/types';

const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Tendencia frente al mismo periodo del mes anterior (null si no hay con qué comparar). */
function trendOf(c: { current: number; previous: number | null } | null | undefined, upIsGood = true): StatTrend | null {
  if (!c || c.previous == null) return null;
  const diff = c.current - c.previous;
  return {
    pct: c.previous !== 0 ? (diff / Math.abs(c.previous)) * 100 : null,
    up: diff >= 0,
    upIsGood,
    caption: 'vs. mes anterior',
  };
}

const lossColumns: Column<LossProcedure>[] = [
  {
    key: 'proc',
    header: 'Procedimiento',
    render: (p) => (
      <div className="min-w-[10rem]">
        <p className="font-medium text-slate-900">
          <span className="mr-1 font-mono text-xs text-slate-500">{p.cups_code}</span>
          {p.procedure_name}
        </p>
        <p className="text-xs text-slate-500">
          {p.entity_name} · {p.exams} exámenes
        </p>
      </div>
    ),
  },
  { key: 'cost', header: 'Costo', align: 'right', hideOnMobile: true, render: (p) => <span className="tabular-nums">{formatCOP(p.avg_cost)}</span> },
  { key: 'rate', header: 'Tarifa', align: 'right', hideOnMobile: true, render: (p) => <span className="tabular-nums">{formatCOP(p.avg_rate)}</span> },
  {
    key: 'margin',
    header: 'Pérdida',
    align: 'right',
    render: (p) => (
      <span className="font-medium tabular-nums text-danger-700" title={`${formatNumber(p.margin_percentage)} %`}>
        {formatCOP(p.margin)}
      </span>
    ),
  },
];

const lotColumns: Column<ExpiringLot>[] = [
  {
    key: 'product',
    header: 'Producto',
    render: (l) => (
      <div className="min-w-[9rem]">
        <p className="font-medium text-slate-900">{l.product_name}</p>
        {l.warehouse_name && <p className="text-xs text-slate-500">{l.warehouse_name}</p>}
      </div>
    ),
  },
  { key: 'lot', header: 'Lote', render: (l) => <span className="whitespace-nowrap font-mono text-xs">{l.lot_number}</span> },
  { key: 'expiry', header: 'Vence', render: (l) => <span className="whitespace-nowrap">{formatDate(l.expiry_date)}</span> },
  {
    key: 'qty',
    header: 'Cantidad',
    align: 'right',
    hideOnMobile: true,
    render: (l) => (
      <span className="whitespace-nowrap tabular-nums">
        {formatNumber(l.current_quantity)} {l.unit && <span className="text-xs text-slate-500">{l.unit}</span>}
      </span>
    ),
  },
  {
    key: 'value',
    header: 'Valor en riesgo',
    align: 'right',
    render: (l) =>
      l.days_until_expiry < 0 ? (
        <span className="font-medium tabular-nums text-red-800" title="Ya vencido: pérdida">
          {formatCOP(l.value_at_risk)}
        </span>
      ) : (
        <span className="tabular-nums">{formatCOP(l.value_at_risk)}</span>
      ),
  },
  { key: 'light', header: 'Estado', render: (l) => <ExpiryBadge date={l.expiry_date} /> },
];


/** Fila de la tabla de inventario: producto + stock vivo por producto. */
interface InventoryRow {
  product: ProductListItem;
  stock: CurrentStock | undefined;
  status: StockStatus;
}

type InventoryFilter = '' | 'atencion' | 'por_vencer';

function SectionCard({ title, icon: Icon, action, children, className }: { title: string; icon: typeof Package; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card min-w-0 ${className ?? ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
          <Icon className="h-5 w-5 text-accent" aria-hidden />
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function alertAction(a: Alert): { label: string; to: string } {
  switch (a.alert_type) {
    case 'stock_minimo':
      return { label: 'Reabastecer', to: a.product_id ? `/productos/${a.product_id}` : '/alertas?tipo=stock_minimo' };
    case 'vencimiento_lote':
      return { label: 'Revisar', to: a.product_id ? `/productos/${a.product_id}` : '/alertas?tipo=vencimiento_lote' };
    case 'vencimiento_contrato':
      return { label: 'Ver contrato', to: a.contract_id ? `/contratos/${a.contract_id}` : '/alertas' };
    default:
      return { label: 'Ver detalle', to: a.product_id ? `/productos/${a.product_id}` : '/alertas' };
  }
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = user?.role;
  const finance = permissions.viewFinance(role);
  const overview = useDashboardOverview();
  const products = useProducts({ page: 1, per_page: 200 });
  const stock = useCurrentStock();
  const alerts = useAlerts({ status: 'activa', per_page: 5 });
  const [invFilter, setInvFilter] = useState<InventoryFilter>('');
  const d = overview.data;
  const k = d?.kpis;
  const loading = overview.isLoading;

  const today = todayBogota();
  const monthName = MONTH_NAMES[Number(today.slice(5, 7)) - 1];
  const longDate = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' }).format(new Date());
  const todayLabel = longDate.charAt(0).toUpperCase() + longDate.slice(1);

  const inventoryRows = useMemo<InventoryRow[]>(() => {
    const byProduct = new Map((stock.data ?? []).map((s) => [s.product_id, s]));
    const order: Record<StockStatus, number> = { critico: 0, bajo: 1, optimo: 2, sin_minimo: 3 };
    return (products.data?.data ?? [])
      .map((p) => ({ product: p, stock: byProduct.get(p.id), status: stockStatus(p.useful_stock, p.stock_minimum) }))
      .sort((a, b) => order[a.status] - order[b.status] || a.product.name.localeCompare(b.product.name, 'es'));
  }, [products.data, stock.data]);

  const filteredRows = inventoryRows.filter((r) =>
    invFilter === 'atencion' ? r.status === 'bajo' || r.status === 'critico' : invFilter === 'por_vencer' ? r.product.expiring_lots_30d > 0 || r.product.expired_lots > 0 : true,
  );

  const inventoryColumns: Column<InventoryRow>[] = [
    {
      key: 'name',
      header: 'Reactivo',
      sortValue: (r) => r.product.name,
      render: ({ product: p }) => (
        <div className="flex min-w-[12rem] items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent" aria-hidden>
            <FlaskConical className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{p.name}</p>
            <p className="truncate text-xs text-muted">
              {p.internal_code ?? 'Sin código'}
              {p.section?.name ? ` · ${p.section.name}` : ''}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'expiry',
      header: 'Fecha vencimiento',
      sortValue: (r) => r.stock?.nearest_expiry ?? null,
      render: ({ product: p, stock: st }) =>
        st?.nearest_expiry ? (
          <div className="whitespace-nowrap">
            <p className="text-sm">
              {formatDate(st.nearest_expiry)}{' '}
              <span className="text-xs text-muted">
                · {st.active_lots} {st.active_lots === 1 ? 'lote' : 'lotes'}
              </span>
            </p>
            <ExpiryBadge date={st.nearest_expiry} />
            {p.expiring_lots_30d > 1 && <p className="mt-0.5 text-xs font-medium text-danger-700">{p.expiring_lots_30d} lotes vencen en &lt; 30 días</p>}
          </div>
        ) : (
          <span className="text-slate-400">Sin lotes</span>
        ),
    },
    {
      key: 'stock',
      header: 'Stock',
      align: 'right',
      sortValue: (r) => r.product.useful_stock,
      render: ({ product: p }) => (
        <div className="whitespace-nowrap text-right tabular-nums" title="Stock útil: sin lotes vencidos ni que vencen en menos de 30 días">
          <p className="font-semibold text-ink">
            {formatNumber(p.useful_stock)} <span className="text-xs font-normal text-muted">{p.unit?.abbreviation ?? ''}</span>
          </p>
          {p.stock_minimum > 0 && <p className="text-xs text-muted">mín. {formatNumber(p.stock_minimum)}</p>}
        </div>
      ),
    },
    { key: 'status', header: 'Estado', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: ({ product: p }) => (
        <ActionMenu
          label={`Acciones de ${p.name}`}
          items={[
            { label: 'Ver detalle', to: `/productos/${p.id}`, icon: Eye },
            ...(permissions.viewInventory(role) ? [{ label: 'Ver lotes', to: `/inventario/lotes?q=${encodeURIComponent(p.name)}`, icon: Boxes }] : []),
            ...(permissions.editOrders(role) ? [{ label: 'Pedido sugerido', to: '/pedidos/sugerido', icon: ShoppingCart }] : []),
          ]}
        />
      ),
    },
  ];

  // Costos y rentabilidad del mes (de los exámenes registrados): costo = ingreso − margen
  const rev = k?.month_revenue;
  const mar = k?.month_margin;
  const cost: Comparison | null = rev && mar ? { current: rev.current - mar.current, previous: rev.previous != null && mar.previous != null ? rev.previous - mar.previous : null } : null;
  const pctNow = rev && mar && rev.current ? (mar.current / rev.current) * 100 : null;
  const pctPrev = rev && mar && rev.previous && mar.previous != null ? (mar.previous / rev.previous) * 100 : null;

  // Franja "Requiere atención hoy"
  const lots = d?.expiring_lots ?? [];
  const soon = lots.filter((l) => l.days_until_expiry >= 0 && l.days_until_expiry <= 7);
  const expired = lots.filter((l) => l.days_until_expiry < 0);
  const soonValue = soon.reduce((s, l) => s + l.value_at_risk, 0);
  const critical = inventoryRows.filter((r) => r.status === 'critico').length;
  const low = inventoryRows.filter((r) => r.status === 'bajo').length;
  const losses = d?.loss_procedures ?? [];
  const lossTotal = losses.reduce((s, p) => s + p.margin, 0);
  const attention: AttentionItem[] = [
    {
      key: 'vencen',
      label: soon.length || !expired.length ? 'Lotes que vencen esta semana' : 'Lotes vencidos en bodega',
      value: formatNumber(soon.length || expired.length),
      detail: soon.length
        ? [`${formatCOP(soonValue)} en juego`, expired.length ? `${expired.length} ya vencidos por descartar` : null]
            .filter(Boolean)
            .join('; ')
        : expired.length
          ? 'Por descartar; nada más vence en 7 días'
          : 'Nada vence en los próximos 7 días',
      tone: soon.length || expired.length ? 'urgent' : 'clear',
      to: '/inventario/lotes',
      action: 'Ver lotes',
    },
    {
      key: 'stock',
      label: 'Reactivos sin stock útil',
      value: formatNumber(critical),
      detail: low ? `${low} más por debajo del mínimo` : critical ? 'Los demás están sobre el mínimo' : 'Todos sobre el mínimo',
      tone: critical || low ? 'urgent' : 'clear',
      to: '/alertas?tipo=stock_minimo',
      action: permissions.editOrders(role) ? 'Revisar y pedir' : 'Ver alertas de stock',
    },
    finance
      ? {
          key: 'perdida',
          label: 'Exámenes que dan pérdida',
          value: losses.length >= 8 ? '8 o más' : formatNumber(losses.length),
          detail: losses.length ? `${formatCOP(lossTotal)} en 90 días, por procedimiento y contrato` : 'Ninguno en los últimos 90 días',
          tone: losses.length ? 'urgent' : 'clear',
          to: '/costeo',
          action: 'Ver costo por prueba',
        }
      : {
          key: 'criticas',
          label: 'Alertas críticas',
          value: formatNumber(k?.critical_alerts ?? 0),
          detail: k ? `${formatNumber(k.active_alerts)} alertas activas en total` : '',
          tone: k?.critical_alerts ? 'urgent' : 'clear',
          to: '/alertas?nivel=critical',
          action: 'Ver alertas',
        },
    permissions.approveOrders(role)
      ? (() => {
          const p = d?.pending;
          const po = p?.purchase_orders ?? 0;
          const tr = p?.transfers ?? 0;
          const rq = p?.requests ?? 0;
          const total = po + tr + rq;
          const parts: string[] = [];
          if (po) parts.push(`${po} pedido${po > 1 ? 's' : ''}`);
          if (tr) parts.push(`${tr} traslado${tr > 1 ? 's' : ''}`);
          if (rq) parts.push(`${rq} solicitud${rq > 1 ? 'es' : ''}`);
          return {
            key: 'pendientes',
            label: 'Pendientes por aprobar',
            value: formatNumber(total),
            detail: total ? parts.join(', ') : 'Todo al día',
            tone: total ? 'urgent' : 'clear',
            to: po ? '/pedidos?status=pendiente_aprobacion' : tr ? '/inventario/traslados?status=pendiente' : '/bodega/solicitudes?status=pendiente',
            action: po ? 'Ver pedidos' : 'Ver pendientes',
          } as AttentionItem;
        })()
      : {
          key: 'valor',
          label: 'Valor del inventario',
          value: formatCOP(k?.inventory_value),
          detail: `${formatNumber(products.data?.total ?? 0)} reactivos activos, a costo promedio`,
          tone: 'neutral' as const,
          to: '/productos',
          action: 'Ver inventario',
        },
  ];
  const mr = d?.pending?.missing_recipes ?? 0;
  if (mr > 0 && (role === 'admin' || role === 'coordinador' || role === 'auxiliar'))
    attention.push({
      key: 'recetas',
      label: 'Exámenes sin receta',
      value: formatNumber(mr),
      detail: 'No se pueden incluir en el plan de compras ni en la estadística de pedido',
      tone: 'urgent',
      to: '/produccion/cups?revisar=0',
      action: '⚠ Configurar recetas',
      actionClass: 'text-sm text-danger-700',
    });

  const quickAccess = [
    { to: '/productos', title: 'Inventario', description: 'Reactivos, lotes y existencias', icon: Package, color: 'blue' as const, show: permissions.viewInventory(role) },
    { to: '/costeo', title: 'Costeo', description: 'Costo real por prueba', icon: Calculator, color: 'violet' as const, show: finance },
    { to: '/reportes', title: 'Reportes', description: 'Excel y reportes gerenciales', icon: FileBarChart, color: 'green' as const, show: permissions.supplyReports(role) || permissions.auditReports(role) },
    { to: '/contratos', title: 'Contratos', description: 'Tarifas y rentabilidad por EPS', icon: FileText, color: 'amber' as const, show: permissions.viewContracts(role) },
    { to: '/admin/audit', title: 'Auditoría', description: 'Quién hizo qué y cuándo', icon: ScrollText, color: 'slate' as const, show: permissions.viewAudit(role) },
  ].filter((q) => q.show);
  const showQuickAccess = role === 'admin' || role === 'coordinador';

  return (
    <div className="space-y-6">
      {/* Encabezado compacto: el espacio de arriba es para lo urgente, no para un saludo */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Hoy en el laboratorio</h1>
          <p className="mt-1 text-sm text-muted">{todayLabel}. Primero lo urgente; el inventario completo y los costos, más abajo.</p>
        </div>
        {permissions.registerExams(role) && (
          <Link to="/exams/register" className="btn-primary self-start sm:self-auto">
            <Plus className="h-4 w-4" aria-hidden /> Registrar examen
          </Link>
        )}
      </div>

      {overview.isError && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-danger-500/30 bg-danger-50 px-4 py-3 text-sm text-danger-700">
          <AlertTriangle className="h-4 w-4" aria-hidden /> No se pudo cargar el panel. Recarga la página; si sigue igual, revisa que el backend esté corriendo.
        </div>
      )}

      <AttentionStrip items={attention} loading={loading || products.isLoading} />

      <ExpiryTimeline lots={d?.expiring_lots} loading={loading} atRisk={d?.expiring_value_90d} expiredValue={d?.expired_value} />

      {/* 4.3 Contenido principal */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]">
        <SectionCard
          title="Inventario de reactivos y consumibles"
          icon={Package}
          action={
            <label className="flex items-center gap-2">
              <span className="sr-only">Mostrar</span>
              <select
                className="rounded-lg border border-line bg-white py-1.5 pl-2 pr-8 text-xs font-medium text-ink focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                value={invFilter}
                onChange={(e) => setInvFilter(e.target.value as InventoryFilter)}
              >
                <option value="">Todos los reactivos</option>
                <option value="atencion">Stock bajo o crítico</option>
                <option value="por_vencer">Con lotes por vencer (30 días)</option>
              </select>
            </label>
          }
        >
          <DataTable
            bare
            data={products.data ? filteredRows : undefined}
            columns={inventoryColumns}
            rowKey={(r) => r.product.id}
            loading={products.isLoading || stock.isLoading}
            pageSize={10}
            onRowClick={(r) => navigate(`/productos/${r.product.id}`)}
            emptyMessage={invFilter ? 'Ningún reactivo coincide con el filtro.' : 'Aún no hay productos registrados.'}
          />
        </SectionCard>

        <div className="min-w-0 space-y-6">
          <SectionCard
            title="Alertas recientes"
            icon={Bell}
            action={
              <Link to="/alertas" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-primary-700 hover:underline">
                Ver todas <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            }
          >
            <div className="px-5">
              {alerts.isLoading ? (
                <div className="space-y-3 py-4">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-12" />
                  ))}
                </div>
              ) : alerts.data?.data.length ? (
                <ul className="divide-y divide-slate-100">
                  {alerts.data.data.map((a) => {
                    const act = alertAction(a);
                    return (
                      <AlertCard
                        key={a.id}
                        severity={a.severity}
                        title={a.title}
                        description={a.message}
                        createdAt={a.created_at}
                        actionLabel={act.label}
                        actionTo={act.to}
                      />
                    );
                  })}
                </ul>
              ) : (
                <p className="flex items-center gap-2 py-6 text-sm text-muted">
                  <CheckCircle2 className="h-4 w-4 text-success-600" aria-hidden /> No hay alertas activas.
                </p>
              )}
            </div>
          </SectionCard>

          {finance && (
            <SectionCard
              title="Costos y rentabilidad del mes"
              icon={Calculator}
              action={
                <Link to={permissions.supplyReports(role) ? '/reportes' : '/contratos'} className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-primary-700 hover:underline">
                  Ver reporte <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              }
            >
              <dl className="divide-y divide-slate-100 px-5">
                <div className="py-4">
                  <dt className="text-sm text-muted">Costo total del mes</dt>
                  <dd className="mt-0.5 text-2xl font-bold tabular-nums text-ink">{loading ? '…' : cost ? formatCOP(cost.current) : '—'}</dd>
                  {trendOf(cost, false) && <TrendIndicator trend={trendOf(cost, false)!} />}
                  <p className="mt-1 text-xs text-muted">Costo real de los exámenes de {monthName}</p>
                </div>
                <div className="py-4">
                  <dt className="text-sm text-muted">Rentabilidad</dt>
                  <dd className="mt-0.5 text-2xl font-bold tabular-nums text-ink">
                    {loading ? '…' : pctNow != null ? `${pctNow.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %` : '—'}
                  </dd>
                  {pctNow != null && pctPrev != null && (
                    <TrendIndicator
                      trend={{
                        pct: null,
                        up: pctNow >= pctPrev,
                        caption: `${Math.abs(pctNow - pctPrev).toLocaleString('es-CO', { maximumFractionDigits: 1 })} puntos vs. mes anterior`,
                      }}
                    />
                  )}
                  <p className="mt-1 text-xs text-muted">Margen {mar ? formatCOP(mar.current) : '—'} sobre lo cobrado</p>
                </div>
              </dl>
            </SectionCard>
          )}
        </div>
      </div>

      {/* Análisis del mes (gráficas y tablas que ya tenía el dashboard) */}
      <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
        {finance && (
          <ChartFrame
            title="Rentabilidad por contrato"
            description={`Margen en pesos de los exámenes de ${monthName} (tarifa cobrada − costo real)`}
            loading={loading}
            empty={!!d && d.profit_by_contract.length === 0}
            emptyMessage="Aún no hay exámenes con contrato este mes."
            table={<ProfitByContractTable data={d?.profit_by_contract ?? []} />}
          >
            <ProfitByContractChart data={d?.profit_by_contract ?? []} />
          </ChartFrame>
        )}
        <ChartFrame
          title="Tendencia de exámenes"
          description={k ? `Últimos 6 meses · ${formatNumber(k.month_exams.current)} en ${monthName}, ${k.exams_today} hoy` : 'Exámenes registrados por mes, últimos 6 meses'}
          loading={loading}
          empty={!!d && d.exam_trend.every((p) => p.exams === 0)}
          emptyMessage="Aún no se han registrado exámenes."
          table={<MonthlyTrendTable data={d?.exam_trend ?? []} metric="exams" />}
        >
          <MonthlyTrendChart data={d?.exam_trend ?? []} metric="exams" />
        </ChartFrame>
      </div>

      <div className="grid gap-6 2xl:grid-cols-2 [&>*]:min-w-0">
        {finance && (
          <SectionCard title="Procedimientos con pérdida" icon={AlertTriangle}>
            <p className="px-5 pt-3 text-xs text-muted">Últimos 90 días: lo cobrado no alcanzó a cubrir el costo real</p>
            <DataTable
              bare
              data={d?.loss_procedures}
              columns={lossColumns}
              rowKey={(p) => `${p.procedure_id}-${p.contract_id}`}
              loading={loading}
              onRowClick={(p) => navigate(`/contratos/${p.contract_id}`)}
              emptyMessage="Ningún procedimiento dio pérdida en los últimos 90 días."
              pageSize={8}
            />
          </SectionCard>
        )}
        <SectionCard
          title="Lotes próximos a vencer"
          icon={Boxes}
          action={
            <Link to="/alertas?tipo=vencimiento_lote" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-primary-700 hover:underline">
              Ver alertas <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
        >
          <p className="px-5 pt-3 text-xs text-muted">
            {d ? (
              <>
                <span className="font-semibold text-danger-700">{formatCOP(d.expiring_value_90d)}</span> en riesgo en los próximos 90 días
                {d.expired_value > 0 && (
                  <>
                    {' · '}
                    <span className="font-semibold text-red-800">{formatCOP(d.expired_value)}</span> ya vencido (descartar)
                  </>
                )}
              </>
            ) : (
              'Usarlos primero o gestionar su devolución'
            )}
          </p>
          <DataTable
            bare
            data={d?.expiring_lots}
            columns={lotColumns}
            rowKey={(l) => l.lot_id}
            loading={loading}
            onRowClick={(l) => navigate(`/productos/${l.product_id}`)}
            emptyMessage="Ningún lote está vencido ni vence en los próximos 90 días."
            pageSize={8}
          />
        </SectionCard>
      </div>

      <TopProceduresPanel finance={finance} monthName={monthName} />

      {/* 4.4 Accesos rápidos */}
      {showQuickAccess && quickAccess.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold text-ink">Accesos rápidos</h2>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-5 stagger-enter">
            {quickAccess.map((q) => (
              <QuickAccessCard key={q.to} to={q.to} title={q.title} description={q.description} icon={q.icon} color={q.color} />
            ))}
          </div>
        </section>
      )}

      {/* 4.5 Estado del sistema */}
      <section className="flex items-center gap-4 rounded-xl border border-success-500/30 bg-success-50 px-5 py-4 shadow-card">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-success-500 text-white">
          <CheckCircle2 className="h-5 w-5" aria-hidden />
        </span>
        <div>
          <p className="font-semibold text-success-700">Sistema en operación</p>
          <p className="text-xs text-success-700/80">
            Última actualización de datos:{' '}
            {overview.dataUpdatedAt
              ? new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }).format(overview.dataUpdatedAt)
              : '—'}
          </p>
        </div>
      </section>
    </div>
  );
}
