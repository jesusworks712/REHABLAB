/**
 * Formato de fechas, moneda y números para Colombia (zona America/Bogota).
 */

export const LAB_TIMEZONE = 'America/Bogota';

// Pesos sin decimales y punto de miles. Intl (es-CO) pone un espacio tras el "$";
// el formato pedido es $1.250.000, así que se arma a mano.
const integerFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });

const compactFormatter = new Intl.NumberFormat('es-CO', { notation: 'compact', maximumFractionDigits: 1 });

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const numberFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });

const dateTimeFormatter = new Intl.DateTimeFormat('es-CO', {
  timeZone: LAB_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** $1.250.000 · -$350.000 */
export function formatCOP(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  const rounded = Math.round(value);
  return `${rounded < 0 ? '-' : ''}$${integerFormatter.format(Math.abs(rounded))}`;
}

/** Para ejes de gráficas: $1,3 M · -$350 mil */
export function formatCOPCompact(value: number): string {
  return `${value < 0 ? '-' : ''}$${compactFormatter.format(Math.abs(value))}`;
}

/** "2026-12" → "dic 2026" */
export function formatMonth(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function formatNumber(value: number | null | undefined): string {
  return value == null ? '—' : numberFormatter.format(value);
}

/** Fecha sin hora ("2027-03-15") → "15/03/2027". No pasa por Date para evitar corrimientos de zona. */
export function formatDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

/** Marca de tiempo del servidor → fecha y hora de Bogotá. */
export function formatDateTime(isoDateTime: string | null | undefined): string {
  if (!isoDateTime) return '—';
  return dateTimeFormatter.format(new Date(isoDateTime));
}

/** Fecha de hoy en Bogotá en formato YYYY-MM-DD. */
export function todayBogota(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: LAB_TIMEZONE }).format(new Date());
}

/** Días calendario desde hoy (Bogotá) hasta la fecha dada. Negativo si ya pasó. */
export function daysUntil(isoDate: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(isoDate) - toUtc(todayBogota())) / 86_400_000);
}

export type ExpiryLevel = 'ok' | 'warning' | 'critical' | 'expired';

/** Semáforo de lotes (Dra. Pilar, dic. 2026): rojo < 6 meses, amarillo 6 a 12 meses, verde > 1 año. */
export const SEMAFORO_ROJO_DIAS = 180;
export const SEMAFORO_AMARILLO_DIAS = 365;

export function expiryLevelDays(days: number): ExpiryLevel {
  if (days < 0) return 'expired';
  if (days < SEMAFORO_ROJO_DIAS) return 'critical';
  if (days <= SEMAFORO_AMARILLO_DIAS) return 'warning';
  return 'ok';
}

export function expiryLevel(isoDate: string): ExpiryLevel {
  return expiryLevelDays(daysUntil(isoDate));
}

export function describeDays(days: number): string {
  if (days < 0) return `Vencido hace ${Math.abs(days)} ${Math.abs(days) === 1 ? 'día' : 'días'}`;
  if (days === 0) return 'Vence hoy';
  return `${days} ${days === 1 ? 'día' : 'días'}`;
}
