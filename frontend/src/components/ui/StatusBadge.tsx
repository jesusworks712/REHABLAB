import Badge from './Badge';
import type { BadgeTone } from './Badge';

export type StockStatus = 'optimo' | 'bajo' | 'critico' | 'sin_minimo';

const STATUS: Record<StockStatus, { tone: BadgeTone; label: string }> = {
  optimo: { tone: 'success', label: 'Óptimo' },
  bajo: { tone: 'warning', label: 'Bajo' },
  critico: { tone: 'danger', label: 'Crítico' },
  sin_minimo: { tone: 'neutral', label: 'Sin mínimo' },
};

/**
 * Estado de existencias con la misma regla del resto del sistema: el mínimo se compara contra el
 * stock ÚTIL (sin lotes vencidos ni que vencen en < 30 días). Crítico = sin stock útil.
 */
export function stockStatus(useful: number, minimum: number | null | undefined): StockStatus {
  if (!minimum || minimum <= 0) return useful > 0 ? 'optimo' : 'sin_minimo';
  if (useful <= 0) return 'critico';
  return useful < minimum ? 'bajo' : 'optimo';
}

interface StatusBadgeProps {
  status: StockStatus;
  /** Texto distinto al predeterminado */
  label?: string;
  title?: string;
}

/** Badge de estado (Óptimo verde, Bajo amarillo, Crítico rojo), siempre con ícono además del color. */
export default function StatusBadge({ status, label, title }: StatusBadgeProps) {
  const cfg = STATUS[status];
  return (
    <Badge tone={cfg.tone} icon title={title}>
      {label ?? cfg.label}
    </Badge>
  );
}
