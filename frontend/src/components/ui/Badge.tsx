import type { ReactNode } from 'react';
import clsx from 'clsx';
import { AlertOctagon, AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

import { daysUntil, describeDays, expiryLevel } from '@/lib/format';
import type { ExpiryLevel } from '@/lib/format';
import type { AlertSeverity, InvimaStatus, LotStatus } from '@/types';

export type BadgeTone = 'success' | 'warning' | 'high' | 'danger' | 'expired' | 'info' | 'neutral';

// Fondo del color al 10 % y texto del mismo color (tono oscuro para que se lea bien sobre blanco)
const tones: Record<BadgeTone, string> = {
  success: 'bg-success-500/10 text-success-700 ring-success-500/20',
  warning: 'bg-warning-500/10 text-warning-700 ring-warning-500/20',
  high: 'bg-orange-500/10 text-orange-700 ring-orange-500/20',
  danger: 'bg-danger-500/10 text-danger-700 ring-danger-500/20',
  // Rojo oscuro: lote ya vencido (pérdida), distinto del rojo "por vencer"
  expired: 'bg-red-800 text-white ring-red-900',
  info: 'bg-info-500/10 text-info-700 ring-info-500/20',
  neutral: 'bg-slate-500/10 text-slate-600 ring-slate-500/20',
};

const icons: Record<BadgeTone, typeof Info> = {
  success: CheckCircle2,
  warning: AlertTriangle,
  high: AlertTriangle,
  danger: AlertOctagon,
  expired: XCircle,
  info: Info,
  neutral: XCircle,
};

interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  /** Mostrar ícono: el estado nunca depende solo del color */
  icon?: boolean;
  title?: string;
}

export default function Badge({ tone = 'neutral', children, icon = false, title }: BadgeProps) {
  const Icon = icons[tone];
  return (
    <span
      title={title}
      className={clsx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition-colors duration-150',
        tones[tone],
      )}
    >
      {icon && <Icon className="h-3.5 w-3.5" aria-hidden />}
      {children}
    </span>
  );
}

const expiryTones: Record<ExpiryLevel, BadgeTone> = { ok: 'success', warning: 'warning', critical: 'danger', expired: 'expired' };

/** Semáforo de vencimiento de un LOTE: rojo < 6 meses, amarillo 6–12 meses, verde > 1 año, rojo oscuro vencido. */
export function ExpiryBadge({ date }: { date: string }) {
  const level = expiryLevel(date);
  const days = daysUntil(date);
  return (
    <Badge tone={expiryTones[level]} icon>
      {level === 'expired' ? `VENCIDO · hace ${-days} ${days === -1 ? 'día' : 'días'}` : describeDays(days)}
    </Badge>
  );
}

const invimaConfig: Record<InvimaStatus, { tone: BadgeTone; label: string }> = {
  vigente: { tone: 'success', label: 'Vigente' },
  por_vencer: { tone: 'warning', label: 'Por vencer' },
  vencido: { tone: 'danger', label: 'Vencido' },
  no_aplica: { tone: 'neutral', label: 'No aplica' },
};

/** Estado INVIMA. Si hay fecha, se recalcula al día de hoy (el guardado puede estar desactualizado). */
export function InvimaBadge({ status, expiry }: { status: InvimaStatus; expiry?: string | null }) {
  let current = status;
  if (expiry && status !== 'no_aplica') {
    const days = daysUntil(expiry);
    current = days < 0 ? 'vencido' : days <= 90 ? 'por_vencer' : 'vigente';
  }
  const { tone, label } = invimaConfig[current];
  return (
    <Badge tone={tone} icon={current !== 'no_aplica'}>
      {label}
    </Badge>
  );
}

const lotStatusConfig: Record<LotStatus, { tone: BadgeTone; label: string }> = {
  disponible: { tone: 'success', label: 'Disponible' },
  agotado: { tone: 'neutral', label: 'Agotado' },
  vencido: { tone: 'danger', label: 'Vencido' },
  cuarentena: { tone: 'warning', label: 'Cuarentena' },
  retirado: { tone: 'neutral', label: 'Retirado' },
};

export function LotStatusBadge({ status }: { status: LotStatus }) {
  const { tone, label } = lotStatusConfig[status];
  return <Badge tone={tone}>{label}</Badge>;
}

export const SEVERITY_LABELS: Record<AlertSeverity, string> = {
  info: 'Baja',
  warning: 'Media',
  high: 'Alta',
  critical: 'Crítica',
};

const severityConfig: Record<AlertSeverity, { tone: BadgeTone; label: string }> = {
  critical: { tone: 'danger', label: SEVERITY_LABELS.critical },
  high: { tone: 'high', label: SEVERITY_LABELS.high },
  warning: { tone: 'warning', label: SEVERITY_LABELS.warning },
  info: { tone: 'info', label: SEVERITY_LABELS.info },
};

export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  const { tone, label } = severityConfig[severity];
  return (
    <Badge tone={tone} icon>
      {label}
    </Badge>
  );
}

export function ActiveBadge({ active }: { active: boolean }) {
  return <Badge tone={active ? 'success' : 'neutral'}>{active ? 'Activo' : 'Inactivo'}</Badge>;
}
