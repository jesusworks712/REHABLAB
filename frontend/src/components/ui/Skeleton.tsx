import clsx from 'clsx';

/** Bloque gris de carga con barrido suave (clase .skeleton en index.css). */
export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('skeleton', className)} aria-hidden />;
}

/** Filas de esqueleto para el cuerpo de una tabla mientras llegan los datos. */
export function SkeletonRows({ columns, rows = 6 }: { columns: number; rows?: number }) {
  // Anchos que varían por fila para que no parezca una cuadrícula rígida
  const widths = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-2/5', 'w-3/5'];
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden>
          {Array.from({ length: columns }, (_, c) => (
            <td key={c} className="px-4 py-4">
              <Skeleton className={clsx('h-3.5', c === 0 ? widths[r % widths.length] : widths[(r + c + 2) % widths.length])} />
              {c === 0 && <Skeleton className="mt-2 h-2.5 w-1/3" />}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/**
 * Página en carga: título, tarjetas y bloque de contenido en gris, con la forma
 * aproximada de lo que va a aparecer. El texto queda para lectores de pantalla.
 */
export function PageSkeleton({ label = 'Cargando…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div aria-hidden>
        <Skeleton className="h-3 w-40" />
        <Skeleton className="mt-4 h-7 w-72 max-w-full" />
        <Skeleton className="mt-2 h-3.5 w-96 max-w-full" />
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card p-5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="mt-3 h-6 w-32" />
            </div>
          ))}
        </div>
        <div className="card mt-6 space-y-4 p-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-4">
              <Skeleton className="h-3.5 flex-1" />
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
