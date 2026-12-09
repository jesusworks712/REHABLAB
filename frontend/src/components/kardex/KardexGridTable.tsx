import { Fragment } from 'react';
import clsx from 'clsx';

import { formatNumber } from '@/lib/format';
import type { KardexGrid } from '@/types';

const n = (v: number) => (v ? formatNumber(v) : '');
// Semáforo de lotes del sistema: rojo < 6 meses, amarillo 6–12 meses, verde > 1 año, vencido
const tono = (d: number) =>
  d < 0 ? 'bg-red-800 text-white' : d < 180 ? 'bg-danger-100 text-danger-700' : d <= 365 ? 'bg-warning-100 text-warning-700' : 'bg-success-100 text-success-700';

/**
 * Cuadrícula mensual con el formato del Excel del laboratorio: una fila por reactivo,
 * una columna por día (ingresos en verde, salidas en negro, devoluciones con ↩),
 * saldo inicial y final.
 */
export default function KardexGridTable({ grid }: { grid: KardexGrid }) {
  const days = Array.from({ length: grid.days_in_month }, (_, i) => i + 1);

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 print:overflow-visible">
      <table className="min-w-full border-collapse text-xs">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th scope="col" className="sticky left-0 z-10 min-w-[14rem] border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold">
              Reactivo / insumo
            </th>
            <th scope="col" className="border-b border-r border-slate-200 px-2 py-2 text-right font-semibold">
              Saldo inicial
            </th>
            {days.map((d) => (
              <th key={d} scope="col" className="min-w-[2.75rem] border-b border-slate-200 px-1 py-2 text-center font-medium tabular-nums">
                {d}
              </th>
            ))}
            <th scope="col" className="border-b border-l border-slate-200 px-2 py-2 text-right font-semibold">Ingresos</th>
            <th scope="col" className="border-b border-slate-200 px-2 py-2 text-right font-semibold">Salidas</th>
            <th scope="col" className="border-b border-slate-200 px-2 py-2 text-right font-semibold">Devol.</th>
            <th scope="col" className="border-b border-l border-slate-200 px-2 py-2 text-right font-semibold">Saldo final</th>
          </tr>
        </thead>
        <tbody>
          {grid.rows.map((r, i) => (
            <Fragment key={r.product_id}>
            {/* Bloques como el formato del laboratorio: reactivos, controles, calibradores… */}
            {r.product_type_label && r.product_type_label !== grid.rows[i - 1]?.product_type_label && (
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={days.length + 6}
                  className="sticky left-0 border-b border-slate-200 bg-slate-100 px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-600"
                >
                  {r.product_type_label}
                </th>
              </tr>
            )}
            <tr className="odd:bg-white even:bg-slate-50/50">
              <th scope="row" className="sticky left-0 z-10 border-b border-r border-slate-200 bg-inherit px-3 py-1.5 text-left font-medium text-slate-900">
                <span className="block">{r.product_name}</span>
                <span className="block font-normal text-slate-500">
                  {[r.brand, r.presentation, r.unit, r.risk_class && `riesgo ${r.risk_class}`].filter(Boolean).join(' · ') ||
                    [r.internal_code, r.unit, r.section].filter(Boolean).join(' · ')}
                </span>
                {!!r.lots?.length && (
                  <span className="mt-1 flex flex-wrap gap-1 font-normal">
                    {r.lots.slice(0, 3).map((l) => (
                      <span
                        key={l.lot_id}
                        className={clsx('rounded px-1.5 py-0.5 text-[10px] tabular-nums', tono(l.days_to_expiry))}
                        title={`Lote ${l.lot_number}: vence ${l.expiry_date} (${l.days_to_expiry} días); en su poder ≈ ${formatNumber(l.quantity)}`}
                      >
                        {l.lot_number} · {l.days_to_expiry < 0 ? 'vencido' : `${l.days_to_expiry} d`}
                      </span>
                    ))}
                    {r.lots.length > 3 && <span className="text-[10px] text-slate-500">+{r.lots.length - 3}</span>}
                  </span>
                )}
              </th>
              <td className="border-b border-r border-slate-200 px-2 text-right tabular-nums">{formatNumber(r.opening_balance)}</td>
              {r.days.map((d) => (
                <td key={d.day} className="border-b border-slate-100 px-1 text-center tabular-nums leading-tight">
                  {d.ingreso > 0 && <span className="block text-success-700">+{n(d.ingreso)}</span>}
                  {d.salida > 0 && <span className="block text-slate-900">−{n(d.salida)}</span>}
                  {d.devolucion > 0 && <span className="block text-primary-700">↩{n(d.devolucion)}</span>}
                </td>
              ))}
              <td className="border-b border-l border-slate-200 px-2 text-right tabular-nums text-success-700">{formatNumber(r.total_ingreso)}</td>
              <td className="border-b border-slate-200 px-2 text-right tabular-nums">{formatNumber(r.total_salida)}</td>
              <td className="border-b border-slate-200 px-2 text-right tabular-nums">{formatNumber(r.total_devolucion)}</td>
              <td
                className={clsx(
                  'border-b border-l border-slate-200 px-2 text-right font-semibold tabular-nums',
                  r.closing_balance < 0 && 'text-danger-700',
                )}
              >
                {formatNumber(r.closing_balance)}
              </td>
            </tr>
            </Fragment>
          ))}
          {!grid.rows.length && (
            <tr>
              <th scope="row" className="sticky left-0 z-10 border-b border-r border-slate-200 bg-white px-3 py-3 text-left font-normal text-slate-500">
                Sin registros en {grid.label}. Usa «Nuevo registro» para empezar.
              </th>
              <td className="border-b border-r border-slate-200 px-2 text-right text-slate-400">—</td>
              {days.map((d) => (
                <td key={d} className="border-b border-slate-100 px-1 py-3" />
              ))}
              <td className="border-b border-l border-slate-200 px-2 text-right text-slate-400">—</td>
              <td className="border-b border-slate-200 px-2 text-right text-slate-400">—</td>
              <td className="border-b border-slate-200 px-2 text-right text-slate-400">—</td>
              <td className="border-b border-l border-slate-200 px-2 text-right text-slate-400">—</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="border-t border-slate-200 px-3 py-2 text-[11px] text-slate-500">
        <span className="text-success-700">+ ingreso</span> · − salida (consumo) · <span className="text-primary-700">↩ devolución</span> · Saldo final = inicial + ingresos − salidas − devoluciones · Lotes en su poder estimados (lo que sale se descuenta del que vence primero)
      </p>
    </div>
  );
}
