import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

import StatCard from './StatCard';
import type { StatColor } from './StatCard';

interface KPICardProps {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  /** Texto secundario bajo la cifra */
  detail?: ReactNode;
  /** Resalta la tarjeta cuando requiere atención */
  tone?: 'default' | 'warning' | 'danger';
  to?: string;
  loading?: boolean;
}

const toneColor: Record<NonNullable<KPICardProps['tone']>, StatColor> = {
  default: 'blue',
  warning: 'amber',
  danger: 'red',
};

/** Compatibilidad: las páginas que ya usaban KPICard ahora se ven como StatCard. */
export default function KPICard({ tone = 'default', ...props }: KPICardProps) {
  return <StatCard {...props} color={toneColor[tone]} />;
}
