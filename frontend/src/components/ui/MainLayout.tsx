import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Bell, CalendarDays, ChevronRight, HelpCircle, Lock, Menu } from 'lucide-react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';

import ChangePasswordModal from '@/components/auth/ChangePasswordModal';
import { useActiveAlertCount } from '@/hooks/useAlerts';
import { useAuth } from '@/hooks/useAuth';
import { authService } from '@/services/api';
import { periodService } from '@/services/labApi';
import { permissions } from '@/lib/permissions';

import SearchBar from './SearchBar';
import Sidebar, { breadcrumbsFor } from './Sidebar';
import UserMenu from './UserMenu';

const COLLAPSED_KEY = 'vitalab_sidebar_collapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Período contable actual (mes en curso) y si está cerrado. */
function PeriodBadge({ linked }: { linked: boolean }) {
  const { data } = useQuery({
    queryKey: ['periods', 'current'],
    queryFn: async () => (await periodService.current()).data,
    staleTime: 5 * 60 * 1000,
  });
  if (!data) return null;
  const closed = data.status === 'cerrado';
  const content = (
    <>
      {closed ? <Lock className="h-3.5 w-3.5" aria-hidden /> : <CalendarDays className="h-3.5 w-3.5" aria-hidden />}
      <span>
        Período {data.label} · {closed ? 'cerrado' : 'abierto'}
      </span>
    </>
  );
  const className = clsx(
    'mr-1 hidden items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset xl:inline-flex',
    closed ? 'bg-danger-500/10 text-danger-700 ring-danger-500/20' : 'bg-success-500/10 text-success-700 ring-success-500/20',
  );
  return linked ? (
    <Link to="/periodos" className={className} title="Ver períodos">
      {content}
    </Link>
  ) : (
    <span className={className}>{content}</span>
  );
}

/** Ayuda breve del sistema (sin enlaces externos: corre local en el laboratorio). */
function HelpButton() {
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
      <button type="button" className="btn-icon h-10 w-10" onClick={() => setOpen((o) => !o)} aria-label="Ayuda" title="Ayuda" aria-expanded={open}>
        <HelpCircle className="h-5 w-5" aria-hidden />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-72 animate-fade-in rounded-xl border border-line bg-white p-4 text-sm shadow-card-hover">
          <p className="font-semibold text-ink">Ayuda rápida</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-muted marker:text-slate-300">
            <li>La búsqueda lleva a reactivos, lotes o procedimientos con el texto ya filtrado.</li>
            <li>La campana muestra las alertas activas (vencimientos, stock, INVIMA y contratos).</li>
            <li>Contrae el menú con el botón de abajo a la izquierda.</li>
            <li>Si olvidaste tu contraseña, pídele al administrador que la restablezca.</li>
          </ul>
          <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-400">RehabLab · complemento de SKYLAB</p>
        </div>
      )}
    </div>
  );
}

export default function MainLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const crumbs = breadcrumbsFor(pathname);
  const showAlerts = !!user && permissions.viewInventory(user.role);
  const { data: activeAlerts } = useActiveAlertCount(showAlerts);

  const toggleCollapsed = () => {
    // Tableta: el menú siempre va angosto; el botón abre el panel completo
    if (!window.matchMedia('(min-width: 1024px)').matches) {
      setMenuOpen(true);
      return;
    }
    setCollapsed((prev) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, prev ? '0' : '1');
      } catch {
        /* sin almacenamiento: solo dura la sesión */
      }
      return !prev;
    });
  };

  const handleLogout = async () => {
    // Registrar el cierre en la auditoría; si falla (red), igual se cierra la sesión
    await authService.logout().catch(() => undefined);
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-canvas">
      <a href="#contenido" className="skip-link">
        Saltar al contenido
      </a>
      <Sidebar mobileOpen={menuOpen} onClose={() => setMenuOpen(false)} collapsed={collapsed} onToggleCollapsed={toggleCollapsed} />

      <div className={clsx('transition-[padding] duration-300 ease-in-out print:pl-0 md:pl-rail', collapsed ? 'lg:pl-rail' : 'lg:pl-sidebar')}>
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 bg-white px-4 shadow-topbar print:hidden sm:px-6">
          <button
            type="button"
            className="btn-icon h-10 w-10 md:hidden"
            onClick={() => setMenuOpen(true)}
            aria-label="Abrir menú"
          >
            <Menu className="h-5 w-5" />
          </button>

          <SearchBar className="hidden sm:block" />
          <div className="flex-1" />

          <div className="flex items-center gap-1 sm:gap-2">
            {user && permissions.viewInventory(user.role) && <PeriodBadge linked={permissions.periods(user.role)} />}
            {showAlerts && (
              <Link to="/alertas" className="btn-icon relative h-10 w-10" title="Alertas" aria-label={`Alertas${activeAlerts ? `: ${activeAlerts} activas` : ''}`}>
                <Bell className="h-5 w-5" aria-hidden />
                {!!activeAlerts && (
                  <span className="absolute right-1 top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-danger-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white">
                    {activeAlerts > 99 ? '99+' : activeAlerts}
                  </span>
                )}
              </Link>
            )}
            <HelpButton />
            <span className="mx-1 hidden h-8 w-px bg-line sm:block" aria-hidden />
            <UserMenu user={user} onChangePassword={() => setPasswordOpen(true)} onLogout={handleLogout} />
          </div>
        </header>

        <main id="contenido" tabIndex={-1} className="mx-auto max-w-7xl px-4 py-5 focus:outline-none sm:px-6 lg:px-8 print:max-w-none print:p-0">
          {crumbs.length > 0 && (
            <nav aria-label="Ruta" className="mb-4 print:hidden">
              <ol className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                {crumbs.map((c, i) => {
                  const last = i === crumbs.length - 1;
                  return (
                    <li key={`${c}-${i}`} className="flex items-center gap-1.5">
                      {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden />}
                      <span className={last ? 'font-semibold text-accent' : undefined} aria-current={last ? 'page' : undefined}>
                        {c}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </nav>
          )}
          <Outlet />
        </main>
        <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      </div>
    </div>
  );
}
