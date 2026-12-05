import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TooltipProps } from 'recharts';

import { formatCOP } from '@/lib/format';
import type { CurrentStock } from '@/types';
import { CHART } from '@/lib/chartTheme';

interface SectionValue {
  section: string;
  value: number;
  products: number;
}

// Una sola serie de magnitud → un solo tono (primary-500), sin leyenda.
const BAR_COLOR = CHART.series;

const compactCOP = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  notation: 'compact',
  maximumFractionDigits: 1,
});

function ChartTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as SectionValue;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium text-slate-900">{row.section}</p>
      <p className="tabular-nums text-slate-700">{formatCOP(row.value)}</p>
      <p className="text-xs text-slate-500">
        {row.products} {row.products === 1 ? 'producto' : 'productos'} con existencias
      </p>
    </div>
  );
}

/**
 * Valor del inventario por sección del laboratorio.
 * Se grafica en pesos (no en unidades) porque cada sección mide en unidades distintas.
 */
export default function StockBySectionChart({ stock }: { stock: CurrentStock[] }) {
  const [showTable, setShowTable] = useState(false);

  const data = useMemo<SectionValue[]>(() => {
    const bySection = new Map<string, SectionValue>();
    for (const row of stock) {
      if (row.total_stock <= 0) continue;
      const section = row.section_name ?? 'Sin sección';
      const entry = bySection.get(section) ?? { section, value: 0, products: 0 };
      entry.value += row.total_stock * row.weighted_avg_cost;
      entry.products += 1;
      bySection.set(section, entry);
    }
    return [...bySection.values()].sort((a, b) => b.value - a.value);
  }, [stock]);

  if (data.length === 0) {
    return (
      <p className="py-12 text-center text-sm text-slate-500">
        Aún no hay existencias registradas. Registra la entrada de un lote para ver el inventario por sección.
      </p>
    );
  }

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button type="button" className="text-xs font-medium text-primary-700 hover:underline" onClick={() => setShowTable((s) => !s)}>
          {showTable ? 'Ver gráfica' : 'Ver como tabla'}
        </button>
      </div>
      {showTable ? (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
              <th className="py-2">Sección</th>
              <th className="py-2 text-right">Productos</th>
              <th className="py-2 text-right">Valor</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={row.section} className="border-b border-slate-100">
                <td className="py-2">{row.section}</td>
                <td className="py-2 text-right tabular-nums">{row.products}</td>
                <td className="py-2 text-right tabular-nums">{formatCOP(row.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div style={{ height: Math.max(200, data.length * 40 + 40) }} role="img" aria-label="Valor del inventario por sección">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 4, left: 8 }} barCategoryGap={8}>
              <CartesianGrid horizontal={false} stroke={CHART.grid} />
              <XAxis
                type="number"
                tickFormatter={(v: number) => compactCOP.format(v)}
                tick={{ fontSize: 12, fill: CHART.tick }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="section"
                width={150}
                tick={{ fontSize: 12, fill: CHART.tickStrong }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<ChartTooltip />} cursor={{ fill: CHART.cursor }} />
              <Bar dataKey="value" fill={BAR_COLOR} radius={[0, 4, 4, 0]} maxBarSize={22} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
