import { useState } from 'react';
import type { ReactNode } from 'react';

interface ChartFrameProps {
  title: string;
  description?: string;
  /** Vista alternativa accesible con los mismos datos */
  table: ReactNode;
  children: ReactNode;
  empty?: boolean;
  emptyMessage?: string;
  loading?: boolean;
  actions?: ReactNode;
}

/** Tarjeta para una gráfica con alternancia gráfica/tabla. */
export default function ChartFrame({ title, description, table, children, empty, emptyMessage, loading, actions }: ChartFrameProps) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className="card flex flex-col p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {description && <p className="text-xs text-slate-500">{description}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {actions}
          {!empty && !loading && (
            <button type="button" className="text-xs font-medium text-primary-700 hover:underline" onClick={() => setShowTable((s) => !s)}>
              {showTable ? 'Ver gráfica' : 'Ver como tabla'}
            </button>
          )}
        </div>
      </div>
      {loading ? (
        <div className="h-64 animate-pulse rounded-lg bg-slate-100" />
      ) : empty ? (
        <p className="flex h-48 items-center justify-center px-6 text-center text-sm text-slate-500">{emptyMessage}</p>
      ) : showTable ? (
        <div className="relative overflow-x-auto">{table}</div>
      ) : (
        children
      )}
    </section>
  );
}
