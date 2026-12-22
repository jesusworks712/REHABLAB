import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TooltipProps } from 'recharts';

import { formatCOP, formatCOPCompact, formatMonth, formatNumber } from '@/lib/format';
import type { MonthPoint } from '@/types';
import { CHART } from '@/lib/chartTheme';

type Metric = 'exams' | 'margin';

const LINE = CHART.series; // accent — una sola serie, sin leyenda

function ExamTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as MonthPoint;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium capitalize text-slate-900">{formatMonth(p.month)}</p>
      <p className="tabular-nums text-slate-800">{formatNumber(p.exams)} exámenes</p>
    </div>
  );
}

function MarginTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as MonthPoint;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium capitalize text-slate-900">{formatMonth(p.month)}</p>
      <p className={`tabular-nums ${p.margin < 0 ? 'text-danger-700' : 'text-slate-800'}`}>
        Margen {formatCOP(p.margin)} {p.margin_percentage != null && `(${formatNumber(p.margin_percentage)}%)`}
      </p>
      <p className="text-xs text-slate-500">
        {p.exams} exámenes · ingreso {formatCOP(p.revenue)}
      </p>
    </div>
  );
}

export function MonthlyTrendTable({ data, metric }: { data: MonthPoint[]; metric: Metric }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
          <th className="py-2">Mes</th>
          <th className="py-2 text-right">Exámenes</th>
          {metric === 'margin' && (
            <>
              <th className="py-2 text-right">Ingreso</th>
              <th className="py-2 text-right">Costo</th>
              <th className="py-2 text-right">Margen</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {data.map((p) => (
          <tr key={p.month} className="border-b border-slate-100">
            <td className="py-2 capitalize">{formatMonth(p.month)}</td>
            <td className="py-2 text-right tabular-nums">{formatNumber(p.exams)}</td>
            {metric === 'margin' && (
              <>
                <td className="py-2 text-right tabular-nums">{formatCOP(p.revenue)}</td>
                <td className="py-2 text-right tabular-nums">{formatCOP(p.cost)}</td>
                <td className={`py-2 text-right tabular-nums ${p.margin < 0 ? 'text-danger-700' : ''}`}>{formatCOP(p.margin)}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Evolución mensual: cantidad de exámenes o margen en pesos. */
export default function MonthlyTrendChart({ data, metric }: { data: MonthPoint[]; metric: Metric }) {
  const ChartTooltip = metric === 'exams' ? ExamTooltip : MarginTooltip;
  const hasNegative = metric === 'margin' && data.some((p) => p.margin < 0);
  return (
    <div className="h-64" role="img" aria-label={metric === 'exams' ? 'Exámenes por mes' : 'Margen por mes'}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
          <CartesianGrid vertical={false} stroke={CHART.grid} />
          <XAxis
            dataKey="month"
            tickFormatter={formatMonth}
            tick={{ fontSize: 12, fill: CHART.tick }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            tickFormatter={metric === 'exams' ? (v: number) => formatNumber(v) : formatCOPCompact}
            tick={{ fontSize: 12, fill: CHART.tick }}
            axisLine={false}
            tickLine={false}
            width={metric === 'exams' ? 40 : 64}
            allowDecimals={false}
          />
          {(hasNegative || metric === 'margin') && <ReferenceLine y={0} stroke={CHART.reference} />}
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: CHART.reference, strokeDasharray: '4 4' }} />
          <Line
            type="monotone"
            dataKey={metric}
            stroke={LINE}
            strokeWidth={2}
            dot={{ r: 4, fill: LINE, stroke: '#fff', strokeWidth: 2 }}
            activeDot={{ r: 6, stroke: '#fff', strokeWidth: 2 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
