import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { TooltipProps } from 'recharts';

import { formatCOP, formatNumber } from '@/lib/format';
import type { CostDistribution } from '@/types';
import { CHART, COST_SERIES } from '@/lib/chartTheme';

// Paleta categórica validada (scripts/validate_palette.js): azul, naranja, aguamarina.
// Contraste < 3:1 en dos tonos → siempre con etiqueta de % y leyenda con texto.
const PARTS = [
  { key: 'direct', label: 'Insumos directos', color: COST_SERIES.direct },
  { key: 'labor', label: 'Mano de obra', color: COST_SERIES.labor },
  { key: 'overhead', label: 'Costos indirectos', color: COST_SERIES.overhead },
] as const;

interface Slice {
  label: string;
  value: number;
  pct: number;
  color: string;
}

function slices(d: CostDistribution): Slice[] {
  return PARTS.map((p) => ({ label: p.label, value: d[p.key], pct: d[`${p.key}_pct`], color: p.color }));
}

function ChartTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const s = payload[0].payload as Slice;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium text-slate-900">{s.label}</p>
      <p className="tabular-nums text-slate-700">
        {formatCOP(s.value)} · {formatNumber(s.pct)} %
      </p>
    </div>
  );
}

export function CostDistributionTable({ data }: { data: CostDistribution }) {
  const total = data.direct + data.labor + data.overhead;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
          <th className="py-2">Componente</th>
          <th className="py-2 text-right">Por examen</th>
          <th className="py-2 text-right">%</th>
        </tr>
      </thead>
      <tbody>
        {slices(data).map((s) => (
          <tr key={s.label} className="border-b border-slate-100">
            <td className="py-2">{s.label}</td>
            <td className="py-2 text-right tabular-nums">{formatCOP(s.value)}</td>
            <td className="py-2 text-right tabular-nums">{formatNumber(s.pct)} %</td>
          </tr>
        ))}
        <tr className="font-semibold">
          <td className="py-2">Costo total</td>
          <td className="py-2 text-right tabular-nums">{formatCOP(total)}</td>
          <td className="py-2 text-right">100 %</td>
        </tr>
      </tbody>
    </table>
  );
}

/** Dona: % insumos, mano de obra e indirectos del costo de un examen. */
export default function CostDistributionChart({ data }: { data: CostDistribution }) {
  const items = slices(data);
  const total = data.direct + data.labor + data.overhead;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative h-56 w-56 shrink-0" role="img" aria-label="Distribución del costo por examen">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={items.filter((s) => s.value > 0)}
              dataKey="value"
              nameKey="label"
              innerRadius="58%"
              outerRadius="92%"
              stroke={CHART.gap}
              strokeWidth={2}
              isAnimationActive={false}
            >
              {items
                .filter((s) => s.value > 0)
                .map((s) => (
                  <Cell key={s.label} fill={s.color} />
                ))}
            </Pie>
            <Tooltip content={<ChartTooltip />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xs text-slate-500">Costo total</span>
          <span className="text-base font-semibold tabular-nums text-slate-900">{formatCOP(total)}</span>
        </div>
      </div>
      <ul className="w-full space-y-3">
        {items.map((s) => (
          <li key={s.label} className="flex items-center gap-3 text-sm">
            <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: s.color }} aria-hidden />
            <span className="flex-1 text-slate-700">{s.label}</span>
            <span className="tabular-nums text-slate-500">{formatCOP(s.value)}</span>
            <span className="w-14 text-right font-semibold tabular-nums text-slate-900">{formatNumber(s.pct)} %</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
