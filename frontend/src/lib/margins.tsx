import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import { formatNumber } from '@/lib/format';

/** Semáforo de margen: verde > 20 %, amarillo 0–20 %, rojo negativo. */
export function marginTone(pct: number | null | undefined): BadgeTone {
  if (pct == null) return 'neutral';
  if (pct < 0) return 'danger';
  if (pct <= 20) return 'warning';
  return 'success';
}

export function MarginBadge({ pct }: { pct: number | null | undefined }) {
  if (pct == null) return <Badge>Sin datos</Badge>;
  return (
    <Badge tone={marginTone(pct)} icon>
      {pct < 0 ? 'Pérdida ' : ''}
      {formatNumber(pct)}%
    </Badge>
  );
}
