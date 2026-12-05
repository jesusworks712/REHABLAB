import type { ReactNode } from 'react';
import clsx from 'clsx';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

export type StatColor = 'green' | 'blue' | 'orange' | 'red' | 'amber' | 'violet' | 'slate';

const circle: Record<StatColor, string> = {
  green: 'bg-success-500/10 text-success-600',
  blue: 'bg-accent/10 text-accent',
  orange: 'bg-orange-500/10 text-orange-600',
  red: 'bg-danger-500/10 text-danger-600',
  amber: 'bg-warning-500/10 text-warning-600',
  violet: 'bg-violet-500/10 text-violet-600',
  slate: 'bg-slate-500/10 text-slate-600',
};

export interface StatTrend {
  /** Variación en %; null si no se puede calcular (p. ej. el periodo anterior es 0) */
  pct: number | null;
  /** Dirección del cambio */
  up: boolean;
  /** Si subir es bueno (verde) o malo (rojo). Por defecto subir es bueno. */
  upIsGood?: boolean;
  /** Texto corto al lado, p. ej. "vs. mes anterior" */
  caption?: ReactNode;
}

interface StatCardProps {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  color?: StatColor;
  trend?: StatTrend | null;
  /** Texto secundario bajo la cifra */
  detail?: ReactNode;
  to?: string;
  loading?: boolean;
}

export function TrendIndicator({ trend }: { trend: StatTrend }) {
  const good = trend.up === (trend.upIsGood ?? true);
  const Icon = trend.up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs">
      <span className={clsx('inline-flex items-center font-semibold', good ? 'text-success-700' : 'text-danger-700')}>
        <Icon className="h-3.5 w-3.5" aria-hidden />
        <span className="sr-only">{trend.up ? 'Subió' : 'Bajó'}</span>
        {trend.pct != null ? `${Math.abs(trend.pct).toLocaleString('es-CO', { maximumFractionDigits: 1 })} %` : ''}
      </span>
      {trend.caption && <span className="text-muted">{trend.caption}</span>}
    </span>
  );
}

/** Tarjeta KPI: ícono en círculo de color, etiqueta, cifra grande y tendencia. */
export default function StatCard({ label, value, icon: Icon, color = 'blue', trend, detail, to, loading }: StatCardProps) {
  const content = (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
      <div className={clsx('flex h-10 w-10 shrink-0 items-center justify-center rounded-full sm:h-12 sm:w-12', circle[color])}>
        <Icon className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted sm:text-sm">{label}</p>
        {loading ? (
          <div className="mt-2 h-7 w-24 animate-pulse rounded bg-slate-200" />
        ) : (
          <p className="mt-0.5 truncate text-lg font-bold tabular-nums text-ink sm:text-2xl" title={typeof value === 'string' ? value : undefined}>{value}</p>
        )}
        {!loading && trend && (
          <p className="mt-1">
            <TrendIndicator trend={trend} />
          </p>
        )}
        {!loading && detail && <p className="mt-1 text-xs text-muted">{detail}</p>}
      </div>
    </div>
  );

  return to ? (
    <Link to={to} className="card card-hover block focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50">
      {content}
    </Link>
  ) : (
    <div className="card">{content}</div>
  );
}
