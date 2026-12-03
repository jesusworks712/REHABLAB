import { useEffect, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

export interface ActionMenuItem {
  label: string;
  to: string;
  icon?: LucideIcon;
}

/** Menú de acciones de una fila (tres puntos). Cierra con Escape o al hacer clic fuera. */
export default function ActionMenu({ items, label = 'Acciones' }: { items: ActionMenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-block text-left" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="btn-icon"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <MoreVertical className="h-4 w-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-48 animate-fade-in overflow-hidden rounded-lg border border-line bg-white py-1 shadow-card-hover">
          {items.map(({ label: text, to, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              role="menuitem"
              className="flex items-center gap-2 px-3 py-2 text-sm text-ink hover:bg-slate-50"
              onClick={() => setOpen(false)}
            >
              {Icon && <Icon className="h-4 w-4 text-muted" aria-hidden />}
              {text}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
