import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { useNavigate } from 'react-router-dom';

import { Skeleton } from '@/components/ui/Skeleton';
import { formatCOP, formatDate, formatNumber, todayBogota } from '@/lib/format';
import type { ExpiringLot } from '@/types';

/**
 * Línea de tiempo de vencimientos (90 días): el elemento propio del panel.
 * Cada lote es un punto en el día en que vence; el tamaño es su valor en pesos y el color,
 * zonas de urgencia (rojo < 30 días = ya no cuenta como stock útil, ámbar 30–90 = valor en riesgo, rojo oscuro vencido); el semáforo de etiquetas usa 6/12 meses.
 * La tabla "Lotes próximos a vencer" del panel es la versión en texto de esta misma vista.
 */

const HORIZON = 90;
const LANES = 5;
const LANE_HEIGHT = 22;
const EXPIRED_SLOT = 11; // % del ancho reservado a la columna "Vencidos"
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

type Zone = 'expired' | 'critical' | 'warning';

const ZONE_DOT: Record<Zone, string> = {
  expired: 'bg-red-800',
  critical: 'bg-danger-500',
  warning: 'bg-warning-500',
};

interface Placed {
  lot: ExpiringLot;
  zone: Zone;
  x: number; // % horizontal
  lane: number;
  size: number; // px
}

function zoneOf(days: number): Zone {
  if (days < 0) return 'expired';
  return days < 30 ? 'critical' : 'warning';
}

function shortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

function addDays(iso: string, days: number): string {
  const dt = new Date(`${iso}T12:00:00`);
  dt.setDate(dt.getDate() + days);
  return dt.toISOString().slice(0, 10);
}

function describeDays(days: number): string {
  if (days < 0) return days === -1 ? 'venció ayer' : `venció hace ${-days} días`;
  if (days === 0) return 'vence hoy';
  return days === 1 ? 'vence mañana' : `vence en ${days} días`;
}

/** Ubica los puntos en carriles para que no se tapen entre sí. */
function place(lots: ExpiringLot[]): { placed: Placed[]; hidden: number } {
  const maxValue = Math.max(1, ...lots.map((l) => l.value_at_risk));
  const sorted = [...lots].sort((a, b) => a.days_until_expiry - b.days_until_expiry || b.value_at_risk - a.value_at_risk);
  const laneEnd: number[] = Array(LANES).fill(-Infinity);
  const expiredCount = { n: 0 };
  const placed: Placed[] = [];
  let hidden = 0;
  for (const lot of sorted) {
    const zone = zoneOf(lot.days_until_expiry);
    const size = 9 + Math.round(Math.sqrt(lot.value_at_risk / maxValue) * 11); // 9–20 px, área ∝ valor
    if (zone === 'expired') {
      // Columna de vencidos: se apilan en filas de 3
      const i = expiredCount.n++;
      const lane = Math.floor(i / 3);
      if (lane >= LANES) {
        hidden++;
        continue;
      }
      placed.push({ lot, zone, x: 2.5 + (i % 3) * 3, lane, size });
      continue;
    }
    const x = EXPIRED_SLOT + (Math.min(lot.days_until_expiry, HORIZON) / HORIZON) * (100 - EXPIRED_SLOT - 1.5);
    const lane = laneEnd.findIndex((end) => x - end >= 2.2);
    if (lane === -1) {
      hidden++;
      continue;
    }
    laneEnd[lane] = x;
    placed.push({ lot, zone, x, lane, size });
  }
  return { placed, hidden };
}

interface ExpiryTimelineProps {
  lots: ExpiringLot[] | undefined;
  loading: boolean;
  atRisk: number | undefined;
  expiredValue: number | undefined;
}

export default function ExpiryTimeline({ lots, loading, atRisk, expiredValue }: ExpiryTimelineProps) {
  const navigate = useNavigate();
  const [active, setActive] = useState<Placed | null>(null);
  const today = todayBogota();
  const { placed, hidden } = useMemo(() => place(lots ?? []), [lots]);

  const ticks = [0, 30, 60, 90].map((d) => ({
    d,
    x: EXPIRED_SLOT + (d / HORIZON) * (100 - EXPIRED_SLOT - 1.5),
    label: d === 0 ? 'Hoy' : shortDate(addDays(today, d)),
  }));
  const x30 = ticks[1].x;
  const trackHeight = LANES * LANE_HEIGHT + 12;

  return (
    <section className="card min-w-0" aria-labelledby="timeline-title">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 id="timeline-title" className="text-lg font-semibold text-ink">
            Vencimientos de los próximos 90 días
          </h2>
          <p className="mt-0.5 text-xs text-muted">Cada punto es un lote en bodega; mientras más grande, más plata en juego.</p>
        </div>
        {!loading && (
          <dl className="flex gap-6 text-right">
            <div>
              <dt className="text-xs text-muted">En riesgo</dt>
              <dd className="font-semibold text-danger-700">{formatCOP(atRisk ?? 0)}</dd>
            </div>
            {!!expiredValue && (
              <div>
                <dt className="text-xs text-muted">Ya vencido</dt>
                <dd className="font-semibold text-red-800">{formatCOP(expiredValue)}</dd>
              </div>
            )}
          </dl>
        )}
      </div>

      <div className="relative overflow-x-auto px-5 pb-4 pt-5">
        {loading ? (
          <Skeleton className="h-36 w-full min-w-[40rem]" />
        ) : !lots?.length ? (
          <p className="py-8 text-center text-sm text-muted">Ningún lote vence en los próximos 90 días.</p>
        ) : (
          <div className="relative min-w-[40rem]" onMouseLeave={() => setActive(null)}>
            {/* Zonas del semáforo */}
            <div className="relative overflow-hidden rounded-lg ring-1 ring-inset ring-line" style={{ height: trackHeight }}>
              <div className="absolute inset-y-0 left-0 bg-red-50" style={{ width: `${EXPIRED_SLOT - 0.6}%` }} />
              <div className="absolute inset-y-0 bg-danger-50/70" style={{ left: `${EXPIRED_SLOT}%`, width: `${x30 - EXPIRED_SLOT}%` }} />
              <div className="absolute inset-y-0 right-0 bg-warning-50/70" style={{ left: `${x30}%` }} />
              {ticks.map((t) => (
                <div key={t.d} className={clsx('absolute inset-y-0 w-px', t.d === 0 ? 'bg-ink/40' : 'bg-slate-300/80')} style={{ left: `${t.x}%` }} aria-hidden />
              ))}

              {placed.map((p) => (
                <button
                  key={p.lot.lot_id}
                  type="button"
                  className={clsx(
                    'absolute -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white transition-transform duration-150 ease-out hover:scale-125 focus:outline-none focus-visible:ring-accent',
                    ZONE_DOT[p.zone],
                    active?.lot.lot_id === p.lot.lot_id && 'scale-125',
                  )}
                  style={{ left: `${p.x}%`, top: 6 + p.lane * LANE_HEIGHT + LANE_HEIGHT / 2, width: p.size, height: p.size }}
                  aria-label={`${p.lot.product_name}, lote ${p.lot.lot_number}: ${describeDays(p.lot.days_until_expiry)} (${formatDate(p.lot.expiry_date)}), ${formatCOP(p.lot.value_at_risk)}`}
                  onMouseEnter={() => setActive(p)}
                  onFocus={() => setActive(p)}
                  onBlur={() => setActive(null)}
                  onClick={() => navigate(`/productos/${p.lot.product_id}`)}
                />
              ))}
            </div>

            {/* Detalle del lote señalado */}
            {active && (
              <div
                role="tooltip"
                className="pointer-events-none absolute z-10 w-64 -translate-x-1/2 animate-fade-in rounded-lg border border-line bg-white p-3 text-xs shadow-card-hover"
                style={{
                  left: `clamp(8rem, ${active.x}%, calc(100% - 8rem))`,
                  top: 6 + active.lane * LANE_HEIGHT + LANE_HEIGHT + 10,
                }}
              >
                <p className="font-semibold text-ink">{active.lot.product_name}</p>
                <p className="mt-0.5 text-muted">
                  Lote {active.lot.lot_number}
                  {active.lot.warehouse_name ? `, ${active.lot.warehouse_name}` : ''}
                </p>
                <p className={clsx('mt-1.5 font-medium', active.zone === 'warning' ? 'text-warning-700' : 'text-danger-700')}>
                  {describeDays(active.lot.days_until_expiry)} ({formatDate(active.lot.expiry_date)})
                </p>
                <p className="mt-0.5 text-ink">
                  {formatNumber(active.lot.current_quantity)} {active.lot.unit ?? ''}, {formatCOP(active.lot.value_at_risk)}
                </p>
              </div>
            )}

            {/* Eje: vencidos, hoy, 30, 60 y 90 días */}
            <div className="relative mt-2 h-5 text-[11px] text-muted" aria-hidden>
              <span className="absolute left-0 font-medium text-red-800">Vencidos</span>
              {ticks.map((t) => (
                <span key={t.d} className={clsx('absolute -translate-x-1/2 whitespace-nowrap', t.d === 0 && 'font-semibold text-ink')} style={{ left: `${t.x}%` }}>
                  {t.label}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {!loading && !!lots?.length && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-100 px-5 py-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-800" aria-hidden /> Vencido: descartar
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-danger-500" aria-hidden /> Menos de 30 días: usar primero
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-warning-500" aria-hidden /> 30 a 90 días
          </span>
          {hidden > 0 && <span className="ml-auto">{hidden} lotes más en la tabla de abajo</span>}
        </div>
      )}
    </section>
  );
}
