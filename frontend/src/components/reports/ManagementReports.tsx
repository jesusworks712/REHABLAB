import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';

import { HorizontalBars, MarginTrendLine } from '@/components/charts/ReportCharts';
import FormField from '@/components/ui/FormField';
import SelectField from '@/components/ui/SelectField';
import { useEpsReport, useMonthlyComparison, useProductionReport, useSupplyConsumption } from '@/hooks/useProcedureLogs';
import { useActiveContracts, useProcedures } from '@/hooks/useProcedures';
import { useProductOptions } from '@/hooks/useProducts';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { formatCOP, formatMonth, formatNumber, todayBogota } from '@/lib/format';
import { downloadReport } from '@/services/api';
import type { ReportKey } from '@/services/api';
import type { ProductionTotals, Semaforo } from '@/types';

type Params = Record<string, string | number | string[] | undefined>;

// --- Piezas comunes ---

function firstOfMonth(): string {
  return `${todayBogota().slice(0, 8)}01`;
}

function useRange(defaultFrom = firstOfMonth()) {
  const [desde, setDesde] = useState(defaultFrom);
  const [hasta, setHasta] = useState(todayBogota());
  const error = !desde || !hasta ? 'Indica las dos fechas' : hasta < desde ? 'La fecha final es anterior a la inicial' : undefined;
  const fields = (
    <>
      <FormField label="Desde" type="date" value={desde} onChange={setDesde} />
      <FormField label="Hasta" type="date" value={hasta} onChange={setHasta} error={hasta && desde && hasta < desde ? 'Anterior a "desde"' : undefined} />
    </>
  );
  return { params: { start_date: desde, end_date: hasta }, error, fields };
}

function ExportButton({ report, params, disabled }: { report: ReportKey; params: Params; disabled?: boolean }) {
  const [loading, setLoading] = useState(false);
  const handle = async () => {
    setLoading(true);
    try {
      toast.success(`Descargado: ${await downloadReport(report, params)}`);
    } catch (err) {
      toast.error(await blobErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };
  return (
    <button type="button" className="btn-secondary" onClick={handle} disabled={disabled || loading} aria-busy={loading}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileSpreadsheet className="h-4 w-4" aria-hidden />}
      Exportar a Excel
    </button>
  );
}

function Panel({ filters, actions, children }: { filters: ReactNode; actions: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-5">
      <div className="card flex flex-col gap-4 p-5 lg:flex-row lg:items-end">
        <div className="grid flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{filters}</div>
        <div className="flex shrink-0 gap-2">{actions}</div>
      </div>
      {children}
    </div>
  );
}

function State({ loading, error, empty, children }: { loading: boolean; error: unknown; empty: boolean; children: ReactNode }) {
  if (error) return <p className="card p-6 text-sm text-danger-700">{getErrorMessage(error, 'No se pudo cargar el reporte')}</p>;
  if (loading) return <div className="card h-64 animate-pulse bg-slate-100" />;
  if (empty) return <p className="card p-10 text-center text-sm text-slate-500">No hay datos para los filtros seleccionados.</p>;
  return <>{children}</>;
}

const th = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500';
const thR = `${th} text-right`;
const td = 'px-3 py-2';
const tdR = 'px-3 py-2 text-right tabular-nums';

function MarginCell({ margin, pct }: { margin: number; pct: number | null }) {
  return (
    <>
      <td className={clsx(tdR, margin < 0 && 'font-medium text-danger-700')}>{formatCOP(margin)}</td>
      <td className={clsx(tdR, pct != null && pct < 0 && 'font-medium text-danger-700')}>{pct == null ? '—' : `${formatNumber(pct)}%`}</td>
    </>
  );
}

function TotalsRow({ label, t, before = 1 }: { label: string; t: ProductionTotals; before?: number }) {
  return (
    <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
      <td className={td} colSpan={before}>
        {label}
      </td>
      <td className={tdR}>{formatNumber(t.exams)}</td>
      <td className={tdR}>{formatCOP(t.total_cost)}</td>
      <td className={tdR}>{formatCOP(t.total_revenue)}</td>
      <MarginCell margin={t.total_margin} pct={t.margin_percentage} />
    </tr>
  );
}

// --- 3.1 Producción por periodo ---

export function ProductionPanel() {
  const range = useRange();
  const [procedureId, setProcedureId] = useState('');
  const [contractId, setContractId] = useState('');
  const { data: procedures } = useProcedures({ per_page: 200 });
  const { data: contracts = [] } = useActiveContracts();
  const params = { ...range.params, procedure_id: procedureId || undefined, contract_id: contractId || undefined };
  const report = useProductionReport(params, !range.error);
  const d = report.data;
  const top = (d?.rows ?? []).slice(0, 10).map((r) => ({
    key: r.procedure_id,
    label: r.procedure_name,
    value: r.exams,
    display: formatNumber(r.exams),
    detail: `${r.cups_code} · costo ${formatCOP(r.total_cost)}`,
  }));

  return (
    <Panel
      filters={
        <>
          {range.fields}
          <SelectField label="Procedimiento" value={procedureId} onChange={setProcedureId} placeholder="Todos" options={(procedures?.data ?? []).map((p) => ({ value: p.id, label: `${p.cups_code} · ${p.name}` }))} />
          <SelectField label="Contrato" value={contractId} onChange={setContractId} placeholder="Todos" options={contracts.map((c) => ({ value: c.id, label: c.entity_name }))} />
        </>
      }
      actions={<ExportButton report="production" params={params} disabled={!!range.error} />}
    >
      <State loading={report.isLoading} error={range.error ? null : report.error} empty={!d?.rows.length}>
        {d && (
          <div className="grid gap-5 xl:grid-cols-5">
            <section className="card overflow-x-auto xl:col-span-3">
              <table className="min-w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    <th className={th}>Procedimiento</th>
                    <th className={thR}>Cantidad</th>
                    <th className={thR}>Costo total</th>
                    <th className={thR}>Ingreso total</th>
                    <th className={thR}>Margen</th>
                    <th className={thR}>Margen %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.rows.map((r) => (
                    <tr key={r.procedure_id}>
                      <td className={td}>
                        <span className="mr-2 font-mono text-xs text-slate-500">{r.cups_code}</span>
                        {r.procedure_name}
                        {r.exams_without_rate > 0 && <span className="ml-1 text-xs text-warning-700">({r.exams_without_rate} sin tarifa)</span>}
                      </td>
                      <td className={tdR}>{formatNumber(r.exams)}</td>
                      <td className={tdR}>{formatCOP(r.total_cost)}</td>
                      <td className={tdR}>{formatCOP(r.total_revenue)}</td>
                      <MarginCell margin={r.total_margin} pct={r.margin_percentage} />
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <TotalsRow label="Total" t={d.totals} />
                </tfoot>
              </table>
              <p className="px-3 py-2 text-xs text-slate-500">Ingreso = cantidad × tarifa cobrada. Margen = ingreso − costo real guardado al registrar.</p>
            </section>
            <section className="card p-5 xl:col-span-2">
              <h3 className="font-semibold text-slate-900">Top 10 procedimientos por cantidad</h3>
              <p className="mb-3 text-xs text-slate-500">Exámenes realizados en el periodo</p>
              <HorizontalBars data={top} ariaLabel="Top 10 procedimientos por cantidad de exámenes" />
            </section>
          </div>
        )}
      </State>
    </Panel>
  );
}

// --- 3.2 Rentabilidad por EPS ---

const semaforoConfig: Record<Semaforo, { icon: typeof CheckCircle2; label: string; cls: string }> = {
  verde: { icon: CheckCircle2, label: 'Sano', cls: 'bg-success-50 text-success-700 ring-success-500/30' },
  amarillo: { icon: AlertTriangle, label: 'Atención', cls: 'bg-warning-50 text-warning-700 ring-warning-500/30' },
  rojo: { icon: XCircle, label: 'Crítico', cls: 'bg-danger-50 text-danger-700 ring-danger-500/30' },
};

function SemaforoBadge({ value }: { value: Semaforo }) {
  const { icon: Icon, label, cls } = semaforoConfig[value];
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', cls)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {label}
    </span>
  );
}

export function EpsPanel() {
  const range = useRange();
  const [contractId, setContractId] = useState('');
  const { data: contracts = [] } = useActiveContracts();
  const params = { ...range.params, contract_id: contractId || undefined };
  const report = useEpsReport(params, !range.error);
  const d = report.data;
  const bars = (d?.rows ?? []).map((r) => ({
    key: r.contract_id,
    label: r.entity_name,
    value: r.total_revenue,
    display: `${formatNumber(r.revenue_share)}%`,
    detail: `Ingreso ${formatCOP(r.total_revenue)} · ${r.exams} exámenes`,
  }));

  return (
    <Panel
      filters={
        <>
          {range.fields}
          <SelectField label="Contrato" value={contractId} onChange={setContractId} placeholder="Todos" options={contracts.map((c) => ({ value: c.id, label: c.entity_name }))} />
        </>
      }
      actions={<ExportButton report="eps-profitability" params={params} disabled={!!range.error} />}
    >
      <State loading={report.isLoading} error={range.error ? null : report.error} empty={!d?.rows.length}>
        {d && (
          <div className="grid gap-5 xl:grid-cols-5">
            <section className="card overflow-x-auto xl:col-span-3">
              <table className="min-w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    <th className={th}>Contrato / EPS</th>
                    <th className={thR}>Realizados</th>
                    <th className={thR}>Costo total</th>
                    <th className={thR}>Ingreso total</th>
                    <th className={thR}>Margen</th>
                    <th className={thR}>Margen %</th>
                    <th className={th}>Semáforo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.rows.map((r) => (
                    <tr key={r.contract_id}>
                      <td className={td}>
                        {r.entity_name}
                        {r.contract_number && <span className="block text-xs text-slate-500">{r.contract_number}</span>}
                      </td>
                      <td className={tdR}>{formatNumber(r.exams)}</td>
                      <td className={tdR}>{formatCOP(r.total_cost)}</td>
                      <td className={tdR}>{formatCOP(r.total_revenue)}</td>
                      <MarginCell margin={r.total_margin} pct={r.margin_percentage} />
                      <td className={td}>
                        <SemaforoBadge value={r.semaforo} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <TotalsRow label="Total" t={d.totals} />
                </tfoot>
              </table>
              <p className="px-3 py-2 text-xs text-slate-500">Semáforo por margen: más de 20 % sano, 10–20 % atención, menos de 10 % crítico.</p>
            </section>
            <section className="card p-5 xl:col-span-2">
              <h3 className="font-semibold text-slate-900">Distribución de ingresos por EPS</h3>
              <p className="mb-3 text-xs text-slate-500">% del ingreso total del periodo</p>
              <HorizontalBars data={bars} ariaLabel="Distribución de ingresos por EPS" />
            </section>
          </div>
        )}
      </State>
    </Panel>
  );
}

// --- 3.3 Comparativo mensual ---

function lastMonths(n: number): string[] {
  const [y, m] = todayBogota().split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const total = y * 12 + (m - 1) - i;
    return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
  });
}

export function MonthlyPanel() {
  const options = useMemo(() => lastMonths(24), []);
  // Por defecto: los 3 meses completos anteriores al actual
  const [selected, setSelected] = useState<string[]>(() => options.slice(1, 4).sort());
  const months = [...selected].sort();
  const report = useMonthlyComparison(months, true);
  const d = report.data;
  const toggle = (m: string) => setSelected((s) => (s.includes(m) ? s.filter((x) => x !== m) : [...s, m]));

  return (
    <div className="space-y-5">
      <div className="card p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-700">Meses a comparar (mínimo 2)</legend>
            <div className="flex flex-wrap gap-2">
              {options.map((m) => {
                const on = selected.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(m)}
                    className={clsx(
                      'rounded-full px-3 py-1 text-sm capitalize ring-1 ring-inset transition-colors',
                      on ? 'bg-primary-600 text-white ring-primary-600' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50',
                    )}
                  >
                    {formatMonth(m)}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <ExportButton report="monthly-comparison" params={{ months }} disabled={months.length < 2} />
        </div>
      </div>

      {months.length < 2 ? (
        <p className="card p-10 text-center text-sm text-slate-500">Selecciona al menos 2 meses.</p>
      ) : (
        <State loading={report.isLoading} error={report.error} empty={!d?.rows.length}>
          {d && (
            <>
              {d.alerts.map((a) => (
                <p key={a} role="alert" className="flex gap-2 rounded-lg bg-danger-50 px-4 py-3 text-sm font-medium text-danger-700">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {a}
                </p>
              ))}
              <div className="grid gap-5 xl:grid-cols-5">
                <section className="card overflow-x-auto xl:col-span-3">
                  <table className="min-w-full text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50">
                      <tr>
                        <th className={th}>Mes</th>
                        <th className={thR}>Exámenes</th>
                        <th className={thR}>Ingreso</th>
                        <th className={thR}>Costo</th>
                        <th className={thR}>Margen</th>
                        <th className={thR}>Margen %</th>
                        <th className={thR}>Cambio</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {d.rows.map((r) => (
                        <tr key={r.month} className={clsx(r.margin_drop_alert && 'bg-danger-50')}>
                          <td className={clsx(td, 'capitalize')}>{formatMonth(r.month)}</td>
                          <td className={tdR}>{formatNumber(r.exams)}</td>
                          <td className={tdR}>{formatCOP(r.total_revenue)}</td>
                          <td className={tdR}>{formatCOP(r.total_cost)}</td>
                          <MarginCell margin={r.total_margin} pct={r.margin_percentage} />
                          <td className={clsx(tdR, r.margin_drop_alert && 'font-semibold text-danger-700')}>
                            {r.change_points == null ? '—' : `${r.change_points > 0 ? '+' : ''}${formatNumber(r.change_points)} pts`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="px-3 py-2 text-xs text-slate-500">Cambio = puntos de margen % frente al mes anterior de la selección. Alerta si cae más de 5 puntos.</p>
                </section>
                <section className="card p-5 xl:col-span-2">
                  <h3 className="font-semibold text-slate-900">Tendencia del margen %</h3>
                  <p className="mb-3 text-xs text-slate-500">Punto rojo: caída de más de 5 puntos</p>
                  <MarginTrendLine
                    data={d.rows.map((r) => ({ month: r.month, pct: r.margin_percentage, exams: r.exams, alert: r.margin_drop_alert }))}
                  />
                </section>
              </div>
            </>
          )}
        </State>
      )}
    </div>
  );
}

// --- 3.4 Consumo de insumos ---

export function SupplyPanel() {
  const range = useRange(lastMonths(3)[2] + '-01');
  const [productId, setProductId] = useState('');
  const { data: products = [] } = useProductOptions();
  const params = { ...range.params, product_id: productId || undefined };
  const report = useSupplyConsumption(params, !range.error);
  const d = report.data;
  const low = d?.rows.filter((r) => r.low_coverage).length ?? 0;

  return (
    <Panel
      filters={
        <>
          {range.fields}
          <SelectField label="Producto" className="sm:col-span-2" value={productId} onChange={setProductId} placeholder="Todos los productos" options={products.map((p) => ({ value: p.id, label: p.name }))} />
        </>
      }
      actions={<ExportButton report="supply-consumption" params={params} disabled={!!range.error} />}
    >
      <State loading={report.isLoading} error={range.error ? null : report.error} empty={!d?.rows.length}>
        {d && (
          <section className="card overflow-x-auto">
            {low > 0 && (
              <p role="alert" className="flex gap-2 border-b border-danger-500/20 bg-danger-50 px-4 py-3 text-sm font-medium text-danger-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                {low} {low === 1 ? 'producto alcanza' : 'productos alcanzan'} para menos de {d.coverage_threshold_days} días con el consumo actual.
              </p>
            )}
            <table className="min-w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50">
                <tr>
                  <th className={th}>Producto</th>
                  <th className={th}>Unidad</th>
                  <th className={thR}>Consumo total</th>
                  <th className={thR}>Costo total</th>
                  <th className={thR}>Stock actual</th>
                  <th className={thR}>Stock útil</th>
                  <th className={thR}>Consumo diario</th>
                  <th className={thR}>Cobertura</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {d.rows.map((r) => (
                  <tr key={r.product_id} className={clsx(r.low_coverage && 'bg-danger-50')}>
                    <td className={clsx(td, r.low_coverage && 'font-medium text-danger-700')}>
                      {r.low_coverage && <AlertTriangle className="mr-1 inline h-4 w-4 align-text-bottom" aria-label="Cobertura baja" />}
                      {r.product_name}
                    </td>
                    <td className={td}>{r.unit ?? '—'}</td>
                    <td className={tdR}>{formatNumber(r.total_consumed)}</td>
                    <td className={tdR}>{formatCOP(r.total_cost)}</td>
                    <td className={tdR}>{formatNumber(r.current_stock)}</td>
                    <td className={tdR}>{formatNumber(r.useful_stock)}</td>
                    <td className={tdR}>{formatNumber(r.daily_average)}</td>
                    <td className={clsx(tdR, r.low_coverage && 'font-semibold text-danger-700')}>
                      {r.coverage_days == null ? '—' : `${formatNumber(Math.floor(r.coverage_days))} días`}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
                  <td className={td} colSpan={3}>
                    Total ({d.days} días)
                  </td>
                  <td className={tdR}>{formatCOP(d.total_cost)}</td>
                  <td colSpan={4} />
                </tr>
              </tfoot>
            </table>
            <p className="px-3 py-2 text-xs text-slate-500">
              Consumo = salidas del inventario (exámenes y salidas manuales). Cobertura = stock útil ÷ consumo diario promedio. Stock útil excluye lotes
              vencidos o que vencen en menos de 30 días.
            </p>
          </section>
        )}
      </State>
    </Panel>
  );
}
