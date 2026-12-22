import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { StatColor } from './StatCard';

const circle: Record<StatColor, string> = {
  green: 'bg-success-500/10 text-success-600',
  blue: 'bg-accent/10 text-accent',
  orange: 'bg-orange-500/10 text-orange-600',
  red: 'bg-danger-500/10 text-danger-600',
  amber: 'bg-warning-500/10 text-warning-600',
  violet: 'bg-violet-500/10 text-violet-600',
  slate: 'bg-slate-500/10 text-slate-600',
};

interface QuickAccessCardProps {
  to: string;
  title: string;
  description: string;
  icon: LucideIcon;
  color?: StatColor;
}

/** Acceso rápido a una sección: ícono grande de color, nombre y descripción. */
export default function QuickAccessCard({ to, title, description, icon: Icon, color = 'blue' }: QuickAccessCardProps) {
  return (
    <Link
      to={to}
      className="card card-hover group flex flex-col items-start gap-3 p-5 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50"
    >
      <div className={clsx('flex h-12 w-12 items-center justify-center rounded-xl transition-transform duration-300 group-hover:scale-110 group-hover:rotate-3', circle[color])}>
        <Icon className="h-6 w-6" aria-hidden />
      </div>
      <div>
        <p className="font-semibold text-ink">{title}</p>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
    </Link>
  );
}
