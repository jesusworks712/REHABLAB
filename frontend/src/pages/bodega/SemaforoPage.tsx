import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer, Tag } from 'lucide-react';
import clsx from 'clsx';

import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useWarehouses } from '@/hooks/useProducts';
import {
  SEMAFORO_AMARILLO_DIAS, SEMAFORO_ROJO_DIAS, formatCOP, formatDate, formatNumber, todayBogota,
} from '@/lib/format';
import { lotService } from '@/services/api';
import type { Lot } from '@/types';

/**
 * Semáforo de vencimientos por bodega o nevera (Jair: «contar cada reactivo y la semaforización
 * es lo que más tiempo me quita»). Usa la regla de la Dra. Pilar: rojo < 6 meses, amarillo 6 a 12 meses,
 * verde > 1 año, vencido. Marca los lotes que cambiaron de color en el mes (hay que cambiarles la
 * etiqueta) y se imprime como hoja de conteo, ordenada por color y vencimiento.
 */
type Color = 'vencido' | 'rojo' | 'amarillo' | 'verde';
const COLORES: { id: Color; label: string; desc: string; dot: string; head: string }[] = [
  { id: 'vencido', label: 'Vencidos', desc: 'Retirar: no se pueden usar', dot: 'bg-red-800', head: 'bg-red-800 text-white' },
  { id: 'rojo', label: 'Rojo', desc: 'Vencen en menos de 6 meses: usar primero o gestionar', dot: 'bg-danger-500', head: 'bg-danger-50 text-danger-700' },
  { id: 'amarillo', label: 'Amarillo', desc: 'Vencen en 6 a 12 meses', dot: 'bg-warning-500', head: 'bg-warning-50 text-warning-700' },
  { id: 'verde', label: 'Verde', desc: 'Más de 1 año', dot: 'bg-success-500', head: 'bg-success-50 text-success-700' },
];

const DIA = 24 * 60 * 60 * 1000;
const dias = (desde: string, hasta: string) => Math.round((Date.parse(hasta) - Date.parse(desde)) / DIA);
const color = (d: number): Color =>
  d < 0 ? 'vencido' : d < SEMAFORO_ROJO_DIAS ? 'rojo' : d <= SEMAFORO_AMARILLO_DIAS ? 'amarillo' : 'verde';

export default function SemaforoPage() {
  const hoy = todayBogota();
  const inicioMes = `${hoy.slice(0, 8)}01`;
  const warehouses = useWarehouses();
  const [bodega, setBodega] = useState('');
  const lots = useQuery({
    queryKey: ['lots', 'semaforo'],
    queryFn: async () => (await lotService.list({ include_expired: true })).data,
  });

  const grupos = useMemo(() => {
    const vivos = (lots.data ?? []).filter(
      (l) => l.current_quantity > 0 && l.status !== 'retirado' && l.status !== 'agotado' && (!bodega || String(l.warehouse_id) === bodega),
    );
    const out: Record<Color, (Lot & { days: number; changed: boolean })[]> = { vencido: [], rojo: [], amarillo: [], verde: [] };
    for (const l of vivos) {
      const d = dias(hoy, l.expiry_date);
      const c = color(d);
      // Cambió de color desde el 1 del mes (o llegó este mes): hay que poner o cambiar la etiqueta
      const changed = l.received_date >= inicioMes || color(dias(inicioMes, l.expiry_date)) !== c;
      out[c].push({ ...l, days: d, changed });
    }
    for (const c of Object.keys(out) as Color[]) out[c].sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
    return out;
  }, [lots.data, bodega, hoy, inicioMes]);

  const cambiaron = Object.values(grupos).flat().filter((l) => l.changed).length;
  const nombreBodega = warehouses.data?.find((w) => String(w.id) === bodega)?.name ?? 'Todas las bodegas y neveras';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Semáforo de vencimientos"
        description="Lotes con existencias por color, del que vence primero al último. Imprímalo como hoja de conteo; los marcados con la etiqueta cambiaron de color este mes."
        actions={
          <button type="button" className="btn-secondary print:hidden" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden /> Imprimir hoja
          </button>
        }
      />
      <div className="flex flex-wrap items-end gap-4 print:hidden">
        <SelectField
          label="Bodega o nevera"
          value={bodega}
          onChange={setBodega}
          placeholder="Todas"
          options={(warehouses.data ?? []).map((w) => ({ value: w.id, label: w.name }))}
          className="w-64"
        />
        {cambiaron > 0 && (
          <p className="flex items-center gap-2 rounded-lg bg-primary-50 px-3 py-2 text-sm text-primary-800">
            <Tag className="h-4 w-4" aria-hidden /> {cambiaron} lote{cambiaron === 1 ? '' : 's'} para etiquetar o re-etiquetar este mes
          </p>
        )}
      </div>
      <p className="hidden text-sm print:block">
        {nombreBodega} · {formatDate(hoy)} · Contó: ______________________ · Revisó: ______________________
      </p>

      <ul className="grid gap-3 sm:grid-cols-4 print:hidden">
        {COLORES.map((c) => {
          const valor = grupos[c.id].reduce((s, l) => s + l.current_quantity * l.unit_cost, 0);
          return (
            <li key={c.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <span className={clsx('h-3 w-3 rounded-full', c.dot)} aria-hidden /> {c.label}
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{grupos[c.id].length}</p>
              {grupos[c.id].length > 0 && (
                <p className="text-xs text-slate-500">
                  {formatCOP(valor)}{c.id === 'vencido' || c.id === 'rojo' ? ' en riesgo' : ' en inventario'}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {lots.isLoading ? (
        <SkeletonRows columns={6} rows={6} />
      ) : (
        COLORES.filter((c) => grupos[c.id].length > 0).map((c) => (
          <section key={c.id} className="card break-inside-avoid overflow-hidden">
            <h2 className={clsx('flex flex-wrap items-baseline gap-2 px-5 py-2.5 text-sm font-semibold', c.head)}>
              {c.label} ({grupos[c.id].length}) <span className="font-normal opacity-80">· {c.desc}</span>
            </h2>
            <div className="relative overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">Producto</th>
                    <th className="px-4 py-2 font-medium">Lote</th>
                    <th className="px-4 py-2 font-medium">Vence</th>
                    <th className="px-4 py-2 text-right font-medium">Días</th>
                    {!bodega && <th className="px-4 py-2 font-medium">Dónde</th>}
                    <th className="px-4 py-2 text-right font-medium">Sistema</th>
                    <th className="px-4 py-2 text-right font-medium print:hidden">Valor</th>
                    <th className="px-4 py-2 font-medium">Contado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {grupos[c.id].map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2">
                        {l.product?.name ?? `Producto ${l.product_id}`}
                        {l.changed && (
                          <span className="ml-2 inline-flex items-center gap-1 rounded bg-primary-50 px-1.5 py-0.5 text-[11px] text-primary-700">
                            <Tag className="h-3 w-3" aria-hidden /> etiquetar
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 font-mono text-xs">{l.lot_number}</td>
                      <td className="whitespace-nowrap px-4 py-2">{formatDate(l.expiry_date)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{l.days}</td>
                      {!bodega && <td className="px-4 py-2 text-xs">{l.warehouse?.name ?? '—'}</td>}
                      <td className="px-4 py-2 text-right tabular-nums">{formatNumber(l.current_quantity)}</td>
                      <td className="px-4 py-2 text-right tabular-nums print:hidden">{formatCOP(l.current_quantity * l.unit_cost)}</td>
                      <td className="px-4 py-2">
                        <span className="inline-block h-5 w-20 border-b border-slate-300" aria-hidden />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}
      {!lots.isLoading && Object.values(grupos).some((g) => g.length > 0) && (
        <section className="hidden break-inside-avoid border-t border-slate-300 pt-4 print:block">
          <h3 className="mb-2 text-sm font-semibold">Resumen</h3>
          <table className="text-sm">
            <tbody>
              {COLORES.filter((c) => grupos[c.id].length > 0).map((c) => (
                <tr key={c.id}>
                  <td className="pr-4 py-0.5">{c.label}</td>
                  <td className="pr-4 py-0.5 text-right tabular-nums">{grupos[c.id].length} lotes</td>
                  <td className="py-0.5 text-right tabular-nums">{formatCOP(grupos[c.id].reduce((s, l) => s + l.current_quantity * l.unit_cost, 0))}</td>
                </tr>
              ))}
              <tr className="border-t border-slate-300 font-semibold">
                <td className="pr-4 py-0.5">Total</td>
                <td className="pr-4 py-0.5 text-right tabular-nums">{Object.values(grupos).flat().length} lotes</td>
                <td className="py-0.5 text-right tabular-nums">{formatCOP(Object.values(grupos).flat().reduce((s, l) => s + l.current_quantity * l.unit_cost, 0))}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}
      {!lots.isLoading && Object.values(grupos).every((g) => g.length === 0) && (
        <p className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center text-slate-600">No hay lotes con existencias aquí.</p>
      )}
    </div>
  );
}
