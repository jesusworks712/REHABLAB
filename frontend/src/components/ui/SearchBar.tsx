import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import clsx from 'clsx';
import { Boxes, Microscope, Package, Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { useAuth } from '@/hooks/useAuth';
import { permissions } from '@/lib/permissions';

interface Target {
  label: string;
  path: string;
  icon: LucideIcon;
}

/**
 * Búsqueda del top bar. No hay un buscador global en la API: lleva al listado que corresponde
 * (productos, lotes o procedimientos) con el texto ya filtrado.
 */
export default function SearchBar({ className }: { className?: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLFormElement>(null);

  const targets: Target[] = permissions.viewInventory(user?.role)
    ? [
        { label: 'Reactivos e insumos', path: '/productos', icon: Package },
        { label: 'Lotes', path: '/inventario/lotes', icon: Boxes },
        { label: 'Procedimientos', path: '/procedimientos', icon: Microscope },
      ]
    : [];

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  if (!targets.length) return null;

  const go = (t: Target) => {
    const text = q.trim();
    navigate(text ? `${t.path}?q=${encodeURIComponent(text)}` : t.path);
    setOpen(false);
    setQ('');
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) go(targets[active] ?? targets[0]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % targets.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a - 1 + targets.length) % targets.length);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const showMenu = open && q.trim().length > 0;

  return (
    <form ref={ref} role="search" onSubmit={onSubmit} className={clsx('relative w-full max-w-[400px]', className)}>
      <label htmlFor="global-search" className="sr-only">
        Buscar
      </label>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <input
        id="global-search"
        type="search"
        autoComplete="off"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder="Buscar reactivo, lote, procedimiento..."
        className="h-10 w-full rounded-full border border-transparent bg-canvas pl-10 pr-4 text-sm text-ink placeholder:text-slate-400 transition-colors focus:border-accent focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        aria-expanded={showMenu}
        aria-controls="global-search-menu"
        role="combobox"
      />
      {showMenu && (
        <ul id="global-search-menu" role="listbox" className="absolute left-0 right-0 z-30 mt-2 animate-fade-in overflow-hidden rounded-xl border border-line bg-white py-1 shadow-card-hover">
          {targets.map((t, i) => {
            const Icon = t.icon;
            return (
              <li key={t.path} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(t)}
                  className={clsx('flex w-full items-center gap-3 px-4 py-2 text-left text-sm', i === active ? 'bg-slate-50 text-ink' : 'text-slate-600')}
                >
                  <Icon className="h-4 w-4 text-muted" aria-hidden />
                  <span>
                    Buscar «<span className="font-semibold text-ink">{q.trim()}</span>» en {t.label.toLowerCase()}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </form>
  );
}
