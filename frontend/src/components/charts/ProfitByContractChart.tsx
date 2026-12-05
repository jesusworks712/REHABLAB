import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TooltipProps } from 'recharts';

import { formatCOP, formatCOPCompact, formatNumber } from '@/lib/format';
import type { ContractProfit } from '@/types';
import { CHART } from '@/lib/chartTheme';

// Polaridad: ganancia vs pérdida. Además del color, la etiqueta lleva el signo.
const GAIN = CHART.gain; // primary-600
const LOSS = CHART.loss; // red-600

function ChartTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const c = payload[0].payload as ContractProfit;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium text-slate-900">{c.entity_name}</p>
      <p className={`tabular-nums ${c.margin < 0 ? 'text-danger-700' : 'text-slate-800'}`}>
        Margen {formatCOP(c.margin)} {c.margin_percentage != null && `(${formatNumber(c.margin_percentage)}%)`}
      </p>
      <p className="text-xs text-slate-500">
        {c.exams} exámenes · ingreso {formatCOP(c.revenue)} · costo {formatCOP(c.cost)}
      </p>
    </div>
  );
}

export function ProfitByContractTable({ data }: { data: ContractProfit[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
          <th className="py-2">EPS / aseguradora</th>
          <th className="py-2 text-right">Exámenes</th>
          <th className="py-2 text-right">Ingreso</th>
          <th className="py-2 text-right">Margen</th>
        </tr>
      </thead>
      <tbody>
        {data.map((c) => (
          <tr key={c.contract_id} className="border-b border-slate-100">
            <td className="py-2">{c.entity_name}</td>
            <td className="py-2 text-right tabular-nums">{c.exams}</td>
            <td className="py-2 text-right tabular-nums">{formatCOP(c.revenue)}</td>
            <td className={`py-2 text-right tabular-nums ${c.margin < 0 ? 'text-danger-700' : ''}`}>{formatCOP(c.margin)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Margen en pesos por EPS (barras horizontales; negativas = pérdida). */
export default function ProfitByContractChart({ data }: { data: ContractProfit[] }) {
  const sorted = [...data].sort((a, b) => b.margin - a.margin);
  return (
    <div style={{ height: Math.max(200, sorted.length * 44 + 40) }} role="img" aria-label="Margen en pesos por contrato">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={sorted} layout="vertical" margin={{ top: 4, right: 72, bottom: 4, left: 8 }} barCategoryGap={8}>
          <CartesianGrid horizontal={false} stroke={CHART.grid} />
          <XAxis type="number" tickFormatter={formatCOPCompact} tick={{ fontSize: 12, fill: CHART.tick }} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="entity_name" width={140} tick={{ fontSize: 12, fill: CHART.tickStrong }} axisLine={false} tickLine={false} />
          <ReferenceLine x={0} stroke={CHART.reference} />
          <Tooltip content={<ChartTooltip />} cursor={{ fill: CHART.cursor }} />
          <Bar dataKey="margin" maxBarSize={22} radius={[0, 4, 4, 0]}>
            {sorted.map((c) => (
              <Cell key={c.contract_id} fill={c.margin < 0 ? LOSS : GAIN} />
            ))}
            <LabelList dataKey="margin" position="right" formatter={(v: number) => formatCOPCompact(v)} style={{ fontSize: 11, fill: CHART.tickStrong }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
