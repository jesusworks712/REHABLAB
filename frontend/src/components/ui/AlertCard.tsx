import clsx from 'clsx';
import { AlertOctagon, AlertTriangle, Info } from 'lucide-react';
import { Link } from 'react-router-dom';

import { LAB_TIMEZONE, todayBogota } from '@/lib/format';
import type { AlertSeverity } from '@/types';
import { softenCaps } from '@/lib/text';

const SEVERITY: Record<AlertSeverity, { icon: typeof Info; circle: string; label: string }> = {
  critical: { icon: AlertOctagon, circle: 'bg-danger-500/10 text-danger-600', label: 'Crítica' },
  high: { icon: AlertTriangle, circle: 'bg-orange-500/10 text-orange-600', label: 'Alta' },
  warning: { icon: AlertTriangle, circle: 'bg-warning-500/10 text-warning-600', label: 'Media' },
  info: { icon: Info, circle: 'bg-info-500/10 text-info-600', label: 'Baja' },
};

/** "Hoy", "Ayer", "Hace 3 días" (días calendario en hora de Bogotá). */
export function relativeDay(iso: string): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: LAB_TIMEZONE }).format(new Date(iso));
  const diff = Math.round((Date.parse(todayBogota()) - Date.parse(day)) / 86_400_000);
  if (diff <= 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  if (diff < 30) return `Hace ${diff} días`;
  const months = Math.floor(diff / 30);
  return months === 1 ? 'Hace 1 mes' : `Hace ${months} meses`;
}

interface AlertCardProps {
  severity: AlertSeverity;
  title: string;
  description: string;
  createdAt: string;
  actionLabel: string;
  actionTo: string;
}

/** Alerta compacta: ícono de severidad, título, descripción corta, antigüedad y botón de acción. */
export default function AlertCard({ severity, title, description, createdAt, actionLabel, actionTo }: AlertCardProps) {
  const cfg = SEVERITY[severity];
  const Icon = cfg.icon;
  return (
    <li className="flex gap-3 py-3">
      <div className={clsx('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', cfg.circle)} title={`Severidad ${cfg.label}`}>
        <Icon className="h-4 w-4" aria-hidden />
        <span className="sr-only">Severidad {cfg.label}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-semibold leading-snug text-ink">{softenCaps(title)}</p>
          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-muted">{relativeDay(createdAt)}</span>
        </div>
        <p className="mt-0.5 line-clamp-2 text-xs text-muted">{softenCaps(description)}</p>
        <Link to={actionTo} className="mt-1.5 inline-flex text-xs font-semibold text-primary-700 hover:underline">
          {actionLabel}
        </Link>
      </div>
    </li>
  );
}
