import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TooltipProps } from 'recharts';

import { formatMonth, formatNumber } from '@/lib/format';
import { CHART } from '@/lib/chartTheme';

// Una sola serie por gráfica: color primario, sin leyenda (el título la nombra)
const PRIMARY = CHART.gain; // primary-600
const AXIS = { fontSize: 12, fill: CHART.tick };

export interface BarDatum {
  key: string | number;
  label: string;
  value: number;
  /** Texto de la etiqueta al final de la barra */
  display: string;
  /** Línea extra en el tooltip */
  detail?: string;
}

function BarTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as BarDatum;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium text-slate-900">{d.label}</p>
      <p className="tabular-nums text-slate-800">{d.display}</p>
      {d.detail && <p className="text-xs text-slate-500">{d.detail}</p>}
    </div>
  );
}

/** Barras horizontales (magnitud), ordenadas de mayor a menor, con el valor al final. */
export function HorizontalBars({ data, ariaLabel }: { data: BarDatum[]; ariaLabel: string }) {
  return (
    <div style={{ height: Math.max(160, data.length * 36 + 24) }} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 64, bottom: 4, left: 4 }} barCategoryGap={6}>
          <CartesianGrid horizontal={false} stroke={CHART.grid} />
          <XAxis type="number" hide domain={[0, 'dataMax']} />
          <YAxis
            type="category"
            dataKey="label"
            width={170}
            tick={AXIS}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v: string) => (v.length > 26 ? `${v.slice(0, 25)}…` : v)}
          />
          <Tooltip content={<BarTooltip />} cursor={{ fill: CHART.cursor }} />
          <Bar dataKey="value" fill={PRIMARY} radius={[0, 4, 4, 0]} maxBarSize={22}>
            <LabelList dataKey="display" position="right" style={{ fontSize: 12, fill: CHART.tickStrong }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface MarginPoint {
  month: string; // YYYY-MM
  pct: number | null;
  exams: number;
  alert: boolean;
}

function LineTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as MarginPoint;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium capitalize text-slate-900">{formatMonth(p.month)}</p>
      <p className="tabular-nums text-slate-800">{p.pct == null ? 'Sin ingresos' : `Margen ${formatNumber(p.pct)}%`}</p>
      <p className="text-xs text-slate-500">{p.exams} exámenes</p>
      {p.alert && <p className="text-xs font-medium text-danger-700">Cae más de 5 puntos</p>}
    </div>
  );
}

/** Tendencia del margen % por mes. Los meses con caída fuerte llevan un punto más grande. */
export function MarginTrendLine({ data }: { data: MarginPoint[] }) {
  return (
    <div className="h-64" role="img" aria-label="Margen porcentual por mes">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 16, right: 24, bottom: 4, left: 0 }}>
          <CartesianGrid vertical={false} stroke={CHART.grid} />
          <XAxis dataKey="month" tickFormatter={formatMonth} tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis tickFormatter={(v: number) => `${v}%`} tick={AXIS} axisLine={false} tickLine={false} width={48} />
          <ReferenceLine y={0} stroke={CHART.reference} />
          <Tooltip content={<LineTooltip />} cursor={{ stroke: CHART.reference }} />
          <Line
            type="monotone"
            dataKey="pct"
            stroke={PRIMARY}
            strokeWidth={2}
            connectNulls
            isAnimationActive={false}
            dot={(props: { cx?: number; cy?: number; payload?: MarginPoint; index?: number }) => (
              <circle
                key={props.index}
                cx={props.cx}
                cy={props.cy}
                r={props.payload?.alert ? 6 : 4}
                fill={props.payload?.alert ? CHART.loss : PRIMARY}
                stroke="#fff"
                strokeWidth={2}
              />
            )}
          >
            <LabelList dataKey="pct" position="top" formatter={(v: number | null) => (v == null ? '' : `${formatNumber(v)}%`)} style={{ fontSize: 12, fill: CHART.tickStrong }} />
          </Line>
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
