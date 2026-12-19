import type { ReactNode } from 'react';
import clsx from 'clsx';
import { Link } from 'react-router-dom';

import { Skeleton } from '@/components/ui/Skeleton';

export interface AttentionItem {
  key: string;
  label: string;
  /** Cifra principal ya formateada */
  value: ReactNode;
  /** Explicación corta debajo de la cifra */
  detail: ReactNode;
  /** urgent = hay algo por resolver (rojo); clear = al día (verde); neutral = dato de contexto */
  tone: 'urgent' | 'clear' | 'neutral';
  to: string;
  action: string;
  /** Clase CSS extra para el texto de acción (ej. destacar una acción crítica) */
  actionClass?: string;
}

/**
 * "Requiere atención hoy": lo que la coordinación debe resolver primero (vencimientos,
 * desabastecimiento, exámenes que dan pérdida), en una sola franja dividida en celdas.
 * El color solo aparece cuando significa algo: rojo si hay que actuar, verde si está al día.
 */
export default function AttentionStrip({ items, loading }: { items: AttentionItem[]; loading: boolean }) {
  return (
    <section aria-labelledby="atencion-title" className="card overflow-hidden">
      <h2 id="atencion-title" className="border-b border-slate-100 px-5 py-3 text-sm font-semibold text-ink">
        Requiere atención hoy
      </h2>
      <div className="grid gap-px bg-slate-100 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((it) => (
          <Link
            key={it.key}
            to={it.to}
            className="group flex flex-col bg-white px-5 py-4 transition-colors duration-150 hover:bg-slate-50 focus:outline-none focus-visible:bg-slate-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500/50"
          >
            <span className="text-sm text-muted">{it.label}</span>
            {loading ? (
              <Skeleton className="mt-2 h-7 w-24" />
            ) : (
              <span
                className={clsx(
                  'mt-1 text-2xl font-bold leading-tight',
                  it.tone === 'urgent' && 'text-danger-700',
                  it.tone === 'clear' && 'text-success-700',
                  it.tone === 'neutral' && 'text-ink',
                )}
              >
                {it.value}
              </span>
            )}
            <span className="mt-1 text-xs text-muted">{loading ? ' ' : it.detail}</span>
            <span className={clsx('mt-2 font-semibold group-hover:underline', it.actionClass ?? 'text-xs text-primary-700')}>{it.action}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
