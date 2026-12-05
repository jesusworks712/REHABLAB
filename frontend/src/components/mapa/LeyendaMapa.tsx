import type { UserRole } from '@/types';

import { EDGE_COLOR, EDGE_PLANNED, ROLE_COLORS } from './mapaTheme';

interface Props {
  roles: { id: UserRole; etiqueta: string }[];
  /** Mapa de actividad: grosor por cantidad y punteado = pendiente. Mapa de roles: punteado = planeado. */
  mode: 'roles' | 'actividad';
}

function Line({ dashed, width = 2, color = EDGE_COLOR }: { dashed?: boolean; width?: number; color?: string }) {
  return (
    <svg width="34" height="10" aria-hidden className="shrink-0">
      <line x1="1" y1="5" x2="33" y2="5" stroke={color} strokeWidth={width} strokeDasharray={dashed ? '5 4' : undefined} strokeLinecap="round" />
    </svg>
  );
}

export default function LeyendaMapa({ roles, mode }: Props) {
  return (
    <div className="flex flex-col gap-3 text-xs text-slate-600 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6">
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Colores por rol">
        {roles.map((r) => (
          <li key={r.id} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: ROLE_COLORS[r.id] }} aria-hidden />
            {r.etiqueta}
          </li>
        ))}
      </ul>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {mode === 'actividad' ? (
          <>
            <li className="flex items-center gap-1.5">
              <Line width={1.5} />
              <Line width={5} /> más grueso = más eventos
            </li>
            <li className="flex items-center gap-1.5">
              <Line dashed /> pendiente por cerrar
            </li>
          </>
        ) : (
          <>
            <li className="flex items-center gap-1.5">
              <Line /> flujo activo
            </li>
            <li className="flex items-center gap-1.5">
              <Line dashed color={EDGE_PLANNED} /> planeado (aún no está en el sistema)
            </li>
          </>
        )}
      </ul>
    </div>
  );
}
