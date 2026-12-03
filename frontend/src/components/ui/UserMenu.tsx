import { useEffect, useRef, useState } from 'react';
import { ChevronDown, KeyRound, LogOut } from 'lucide-react';

import { ROLE_LABELS } from '@/lib/permissions';
import type { User } from '@/types';

function initials(name: string | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

interface UserMenuProps {
  user: User | null;
  onChangePassword: () => void;
  onLogout: () => void;
}

/** Avatar con iniciales + nombre y rol; al hacer clic: cambiar contraseña y cerrar sesión. */
export default function UserMenu({ user, onChangePassword, onLogout }: UserMenuProps) {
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
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-3 rounded-full py-1 pl-1 pr-2 transition-colors hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Menú de ${user?.full_name ?? 'usuario'}`}
      >
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-sm font-semibold text-white" aria-hidden>
          {initials(user?.full_name)}
        </span>
        <span className="hidden text-left leading-tight sm:block">
          <span className="block max-w-[11rem] truncate text-sm font-semibold text-ink">{user?.full_name ?? '—'}</span>
          <span className="block text-xs text-muted">{user ? ROLE_LABELS[user.role] : ''}</span>
        </span>
        <ChevronDown className="hidden h-4 w-4 text-slate-400 sm:block" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-56 animate-fade-in overflow-hidden rounded-xl border border-line bg-white py-1 shadow-card-hover">
          <div className="border-b border-slate-100 px-4 py-3 sm:hidden">
            <p className="truncate text-sm font-semibold text-ink">{user?.full_name}</p>
            <p className="text-xs text-muted">{user ? ROLE_LABELS[user.role] : ''}</p>
          </div>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ink hover:bg-slate-50"
            onClick={() => {
              setOpen(false);
              onChangePassword();
            }}
          >
            <KeyRound className="h-4 w-4 text-muted" aria-hidden /> Cambiar contraseña
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-danger-700 hover:bg-danger-50"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            <LogOut className="h-4 w-4" aria-hidden /> Cerrar sesión
          </button>
        </div>
      )}
    </div>
  );
}
