import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Printer, ShoppingCart } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import MonthPicker, { currentMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { parseDecimal } from '@/lib/forms';
import { formatDateTime, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { productionService } from '@/services/labApi';
import type { GenerateResult, StatisticRow } from '@/types';

import { SourceBadge } from './ProductionSummaryPage';

const num = (v: number | null | undefined) => (v == null ? '—' : formatNumber(v));

interface Props {
  /** Modo "pedido sugerido": cantidades y notas editables y botón para generar los borradores */
  orderMode?: boolean;
}

/**
 * Estadística de pedidos estilo PORTAFOLIO: consumo de los meses base anteriores (12 por defecto)
 * según la producción × receta, promedio de los meses con datos + margen + controles, para los días
 * de cobertura (37), menos stock útil, lo que tienen los bacteriólogos y lo ya pedido, dividido por
 * el rendimiento de la presentación y redondeado al más cercano.
 */
export default function StatisticsPage({ orderMode = false }: Props) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const period = params.get('periodo') ?? currentMonth();
  const [year, m] = splitMonth(period);
  const [search, setSearch] = useState('');
  const [onlyToOrder, setOnlyToOrder] = useState(orderMode);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [result, setResult] = useState<GenerateResult | null>(null);
  const canCalculate = permissions.calculateStatistics(user?.role);
  const canOrder = permissions.editOrders(user?.role);

  const stats = useQuery({
    queryKey: ['production', 'statistics', period],
    queryFn: async () => (await productionService.statistics(period)).data,
  });

  // Cantidades iniciales = lo que falta pedir según la estadística
  useEffect(() => {
    if (!stats.data) return;
    setQty(Object.fromEntries(stats.data.rows.map((r) => [r.product_id, r.to_order != null ? String(r.to_order) : ''])));
    setNotes(Object.fromEntries(stats.data.rows.map((r) => [r.product_id, r.order_notes ?? ''])));
    setResult(null);
  }, [stats.data]);

  const calculate = useMutation({
    mutationFn: () => productionService.calculate(year, m),
    onSuccess: ({ data }) => {
      qc.setQueryData(['production', 'statistics', period], data);
      toast.success(`Estadística calculada: ${data.rows.length} productos`);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const generate = useMutation({
    mutationFn: () =>
      productionService.generateOrder({
        period,
        lines: (stats.data?.rows ?? [])
          .map((r) => ({ product_id: r.product_id, presentations: parseDecimal(qty[r.product_id] ?? '') ?? 0, notes: notes[r.product_id] ?? null }))
          .filter((l) => l.presentations > 0 || l.notes),
      }),
    onSuccess: ({ data }) => {
      setResult(data);
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      toast.success(data.orders.length ? `Se crearon ${data.orders.length} borradores de pedido` : 'No se creó ningún pedido');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (stats.data?.rows ?? []).filter(
      (r) =>
        (!q || `${r.product_name} ${r.internal_code ?? ''} ${r.section ?? ''} ${r.cups_codes.join(' ')}`.toLowerCase().includes(q)) &&
        (!onlyToOrder || (r.to_order ?? 0) > 0 || (parseDecimal(qty[r.product_id] ?? '') ?? 0) > 0),
    );
  }, [stats.data, search, onlyToOrder, qty]);

  const sections = useMemo(() => {
    const map = new Map<string, StatisticRow[]>();
    for (const r of rows) {
      const k = r.section ?? 'Sin sección';
      map.set(k, [...(map.get(k) ?? []), r]);
    }
    return [...map.entries()];
  }, [rows]);

  const s = stats.data;
  const linesToOrder = (s?.rows ?? []).filter((r) => (parseDecimal(qty[r.product_id] ?? '') ?? 0) > 0).length;
  const colCount = 13 + (s?.months.length ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={orderMode ? 'Pedido sugerido' : 'Estadística de pedidos'}
        description={
          orderMode
            ? 'Revisa y ajusta las presentaciones a pedir. Se crea un borrador por proveedor (el mejor calificado del catálogo), que luego pasa a aprobación.'
            : s
              ? `Consumo esperado = producción × receta. Total = (promedio de ${s.parameters.base_months} meses con datos + ${s.parameters.safety_percent} % + controles) para ${s.parameters.coverage_days} días. Presentaciones = total ÷ rendimiento, al más cercano. Se descuenta lo que tienen los bacteriólogos (Kardex).`
              : 'Consumo esperado = producción × receta, dividido por el rendimiento de la presentación.'
        }
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <button type="button" className="btn-secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden /> Imprimir
            </button>
            {canCalculate && (
              <button type="button" className="btn-secondary" disabled={calculate.isPending} onClick={() => calculate.mutate()}>
                <Calculator className="h-4 w-4" aria-hidden /> {calculate.isPending ? 'Calculando…' : s?.calculated_at ? 'Recalcular' : 'Calcular'}
              </button>
            )}
            {!orderMode && canOrder && (
              <Link to={`/pedidos/sugerido?periodo=${period}`} className="btn-primary">
                <ShoppingCart className="h-4 w-4" aria-hidden /> Armar pedido
              </Link>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-4 print:hidden">
        <MonthPicker label="Pedido para el mes" value={period} onChange={(v) => setParams({ periodo: v }, { replace: true })} />
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar producto, sección o CUPS" />
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={onlyToOrder} onChange={(e) => setOnlyToOrder(e.target.checked)} />
          Solo lo que hay que pedir
        </label>
      </div>

      {s && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
          <span>Meses base:</span>
          {s.months.map((mo) => (
            <span key={mo.period} className="inline-flex items-center gap-1">
              {mo.label} <SourceBadge source={mo.source} />
            </span>
          ))}
          {s.calculated_at && (
            <span className="ml-auto text-xs">
              Calculada {formatDateTime(s.calculated_at)}
              {s.calculated_by ? ` por ${s.calculated_by}` : ''}
            </span>
          )}
        </div>
      )}

      {stats.isError && <p className="text-sm text-danger-700">{getErrorMessage(stats.error)}</p>}
      {s && !s.rows.length && (
        <div className="card p-8 text-center text-sm text-slate-500">
          Aún no se ha calculado la estadística de {s.label}.{' '}
          {canCalculate ? 'Usa «Calcular» para generarla con la producción de los meses anteriores.' : 'Pídele a coordinación que la calcule.'}
        </div>
      )}

      {result && (
        <div className="card space-y-2 border-success-500 p-4">
          <h2 className="font-semibold text-slate-900">Resultado</h2>
          {result.orders.map((o) => (
            <p key={o.id} className="text-sm">
              <Link to={`/orders/${o.id}`} className="font-medium text-primary-700 hover:underline">
                {o.order_number}
              </Link>{' '}
              · {o.supplier_name} · {o.items_count} productos (borrador)
            </p>
          ))}
          {result.skipped.length > 0 && (
            <div className="text-sm text-warning-700">
              <p className="font-medium">No se incluyeron:</p>
              <ul className="list-inside list-disc">
                {result.skipped.map((x) => (
                  <li key={x.product_id}>
                    {x.product_name}: {x.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.orders.length > 0 && (
            <button type="button" className="btn-secondary" onClick={() => navigate('/orders')}>
              Ir a pedidos
            </button>
          )}
        </div>
      )}

      {s && s.rows.length > 0 && (
        <div className="card overflow-x-auto print:overflow-visible print:border-0 print:shadow-none">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th scope="col" className="sticky left-0 z-10 min-w-[14rem] bg-slate-50 px-3 py-2 text-left font-semibold">Producto</th>
                {s.months.map((mo) => (
                  <th key={mo.period} scope="col" className="px-2 py-2 text-right font-medium">
                    {mo.label}
                  </th>
                ))}
                <th scope="col" className="px-2 py-2 text-right font-semibold">Suma</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Promedio</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">+{s.parameters.safety_percent} %</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Controles</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Total</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Rendim.</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Present. sugeridas</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Stock útil</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">En pedidos</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">{orderMode ? 'A pedir (pres.)' : 'Faltan (pres.)'}</th>
                <th scope="col" className="min-w-[12rem] px-2 py-2 text-left font-semibold">Notas</th>
              </tr>
            </thead>
            {sections.map(([section, list]) => (
              <tbody key={section}>
                <tr>
                  <th colSpan={colCount} scope="colgroup" className="bg-slate-100 px-3 py-1.5 text-left text-xs font-semibold text-slate-600">
                    {section}
                  </th>
                </tr>
                {list.map((r) => (
                  <tr key={r.product_id} className="border-b border-slate-100 align-top">
                    <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-1.5 text-left font-medium text-slate-900">
                      <span className="block">{r.product_name}</span>
                      <span className="block font-normal text-slate-500">
                        {[r.internal_code, r.presentation, r.unit].filter(Boolean).join(' · ')}
                      </span>
                      {r.cups_codes.length > 0 && <span className="block font-mono font-normal text-slate-400">{r.cups_codes.join(', ')}</span>}
                      {r.status === 'pendiente_validar' && <Badge tone="warning">Pendiente de validar</Badge>}
                    </th>
                    {r.months.map((mo) => (
                      <td key={mo.period} className="px-2 py-1.5 text-right tabular-nums">
                        {num(mo.value)}
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(r.sum_last_5_months)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(r.avg_last_3_months)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(r.additional_20_percent)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(r.controls_validations)}</td>
                    <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{num(r.total_suggested)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(r.yield_per_presentation)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(r.suggested_order_quantity)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(r.useful_stock)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{num(r.pending_in_orders)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {orderMode ? (
                        <input
                          className="input w-20 px-2 py-1 text-right text-xs"
                          inputMode="decimal"
                          aria-label={`Presentaciones a pedir de ${r.product_name}`}
                          value={qty[r.product_id] ?? ''}
                          onChange={(e) => setQty((prev) => ({ ...prev, [r.product_id]: e.target.value }))}
                        />
                      ) : (
                        <span className={(r.to_order ?? 0) > 0 ? 'font-semibold text-warning-700' : undefined}>{num(r.to_order)}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {orderMode ? (
                        <input
                          className="input px-2 py-1 text-xs"
                          aria-label={`Notas de ${r.product_name}`}
                          maxLength={1000}
                          value={notes[r.product_id] ?? ''}
                          onChange={(e) => setNotes((prev) => ({ ...prev, [r.product_id]: e.target.value }))}
                        />
                      ) : (
                        <span className="text-slate-600">{r.order_notes ?? ''}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}

      {orderMode && s && s.rows.length > 0 && canOrder && (
        <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-slate-200 bg-white/95 py-3 print:hidden">
          <span className="text-sm text-slate-600">{linesToOrder} productos con cantidad</span>
          <button type="button" className="btn-primary" disabled={!linesToOrder || generate.isPending} onClick={() => generate.mutate()}>
            <ShoppingCart className="h-4 w-4" aria-hidden /> {generate.isPending ? 'Generando…' : 'Generar borradores de pedido'}
          </button>
        </div>
      )}
    </div>
  );
}
