import clsx from 'clsx';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import type { KardexEntry, MovementType } from '@/types';

import { formatNumber } from './format';

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  entrada: 'Entrada',
  salida: 'Salida',
  ajuste_entrada: 'Ajuste (+)',
  ajuste_salida: 'Ajuste (−)',
  devolucion: 'Devolución',
  traslado_salida: 'Traslado (salida)',
  traslado_entrada: 'Traslado (entrada)',
};

const MOVEMENT_TONES: Record<MovementType, BadgeTone> = {
  entrada: 'success',
  salida: 'info',
  ajuste_entrada: 'warning',
  ajuste_salida: 'warning',
  devolucion: 'neutral',
  traslado_salida: 'neutral',
  traslado_entrada: 'neutral',
};

/** Movimientos que suman al inventario. */
export const isIncoming = (type: MovementType) => type === 'entrada' || type === 'ajuste_entrada' || type === 'traslado_entrada';

export function MovementTypeBadge({ type }: { type: MovementType }) {
  return <Badge tone={MOVEMENT_TONES[type]}>{MOVEMENT_LABELS[type]}</Badge>;
}

/** Cantidad con signo: +10 en verde para entradas, −3 para salidas. */
export function signedQuantity(m: Pick<KardexEntry, 'movement_type' | 'quantity'>) {
  const incoming = isIncoming(m.movement_type);
  return (
    <span className={clsx('font-medium tabular-nums', incoming ? 'text-success-700' : 'text-slate-800')}>
      {incoming ? '+' : '−'}
      {formatNumber(m.quantity)}
    </span>
  );
}
