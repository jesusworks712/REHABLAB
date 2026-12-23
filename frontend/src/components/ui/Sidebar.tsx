import { useEffect, useState } from 'react';
import clsx from 'clsx';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  BellRing,
  Boxes,
  Calculator,
  CalendarCheck,
  CheckSquare,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  Cog,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  FlaskConical,
  History,
  LayoutDashboard,
  ListChecks,
  Microscope,
  Network,
  Package,
  PackageOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  ReceiptText,
  Scale,
  ScrollText,
  ShoppingCart,
  Sparkles,
  Table2,
  TrafficCone,
  Thermometer,
  Truck,
  Upload,
  Users,
  Wrench,
  X,
  Building2,
  ClipboardPen,
  ShieldAlert,
  LifeBuoy,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';

import { useQuery } from '@tanstack/react-query';

import { useActiveAlertCount } from '@/hooks/useAlerts';
import { noticeService, requestService } from '@/services/bodegaApi';
import { supportService } from '@/services/supportApi';
import { useAuth } from '@/hooks/useAuth';
import { permissions } from '@/lib/permissions';
import type { UserRole } from '@/types';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Si se define, solo se muestra a los roles que lo cumplen */
  visible?: (role: UserRole | undefined) => boolean;
}

const p = permissions;

export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'General',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true, visible: p.viewDashboard },
      { to: '/mapa', label: 'Mapa del sistema', icon: Network, visible: p.viewMap },
      { to: '/avisos', label: 'Avisos', icon: BellRing, visible: p.viewNotices },
      { to: '/soporte', label: 'Soporte y mejoras', icon: LifeBuoy, visible: p.everyone },
    ],
  },
  {
    title: 'Inventario',
    items: [
      { to: '/productos', label: 'Productos', icon: Package, visible: p.viewInventory },
      { to: '/inventario/lotes', label: 'Lotes', icon: Boxes, visible: p.viewInventory },
      { to: '/movimientos', label: 'Movimientos', icon: ArrowLeftRight, end: true, visible: p.viewInventory },
      { to: '/inventario/traslados', label: 'Traslados', icon: Truck, visible: p.transfers },
      { to: '/inventario/conteos', label: 'Conteo físico', icon: ClipboardCheck, visible: p.viewInventory },
      { to: '/bodega/solicitudes', label: 'Solicitudes de bodega', icon: PackageOpen, visible: (r) => p.viewRequests(r) && r !== 'bacteriologo' },
      { to: '/bodega/kardex', label: 'Kardex de bodega', icon: ClipboardList, visible: p.viewWarehouseKardex },
      { to: '/inventario/temperaturas', label: 'Temperaturas', icon: Thermometer, visible: p.viewTemperatures },
      { to: '/inventario/semaforo', label: 'Semáforo de vencimientos', icon: TrafficCone, visible: p.viewInventory },
      { to: '/inventario/carga-masiva', label: 'Carga masiva', icon: Upload, visible: p.bulkImport },
      { to: '/alertas', label: 'Alertas', icon: Bell, visible: p.viewInventory },
    ],
  },
  {
    title: 'Kardex',
    items: [
      { to: '/kardex', label: 'Mi Kardex', icon: ClipboardList, end: true, visible: p.kardex },
      { to: '/bodega/solicitudes', label: 'Pedir a bodega', icon: PackageOpen, visible: (r) => r === 'bacteriologo' },
      { to: '/kardex/resumen', label: 'Kardex por bacteriólogo', icon: ListChecks, visible: p.superviseKardex },
    ],
  },
  {
    title: 'Exámenes',
    items: [
      { to: '/exams/register', label: 'Registrar examen', icon: FlaskConical, visible: p.registerExams },
      { to: '/exams/history', label: 'Historial', icon: History, visible: p.viewExamHistory },
    ],
  },
  {
    title: 'Producción',
    items: [
      { to: '/produccion/enterprise', label: 'Estadísticas Enterprise', icon: FileSpreadsheet, visible: p.viewProduction },
      { to: '/produccion/importar', label: 'Importar producción', icon: FileUp, visible: p.production },
      { to: '/produccion/resumen', label: 'Resumen de producción', icon: BarChart3, visible: p.viewProduction },
      { to: '/produccion/portafolio', label: 'PORTAFOLIO', icon: Table2, visible: p.viewStatistics },
      { to: '/produccion/plan-compras', label: 'Plan de compras', icon: ClipboardList, visible: p.viewStatistics },
      { to: '/produccion/cups', label: 'Exámenes (CUPS)', icon: ListChecks, visible: p.viewProduction },
      { to: '/produccion/estadistica', label: 'Estadística de pedidos', icon: Sparkles, visible: p.viewStatistics },
      { to: '/conciliacion', label: 'Conciliación mensual', icon: Scale, visible: p.viewProduction },
      { to: '/periodos', label: 'Cierre de períodos', icon: CalendarCheck, visible: p.periods },
    ],
  },
  {
    title: 'Costeo',
    items: [
      { to: '/procedimientos', label: 'Procedimientos', icon: Microscope, visible: p.viewInventory },
      { to: '/costeo', label: 'Costo por prueba', icon: Receipt, visible: p.viewFinance },
      { to: '/costos-indirectos', label: 'Costos indirectos', icon: Calculator, visible: p.viewOverhead },
      { to: '/equipos', label: 'Equipos', icon: Wrench, visible: p.settings },
    ],
  },
  {
    title: 'Contratos',
    items: [{ to: '/contratos', label: 'Contratos', icon: FileText, visible: p.viewContracts }],
  },
  {
    title: 'Compras',
    items: [
      { to: '/orders', label: 'Pedidos', icon: ShoppingCart, end: true, visible: p.viewOrders },
      { to: '/pedidos/sugerido', label: 'Pedido sugerido', icon: Sparkles, visible: p.editOrders },
      { to: '/pedidos/aprobar', label: 'Aprobar pedidos', icon: CheckSquare, visible: p.approveOrders },
      { to: '/pedidos/seccion', label: 'Pedidos por sección', icon: ClipboardPen, visible: p.viewSectionOrders },
      { to: '/suppliers', label: 'Proveedores', icon: Truck, visible: p.viewSuppliers },
      { to: '/facturas', label: 'Facturas recibidas', icon: ReceiptText, visible: (r) => p.viewOrders(r) && r !== 'bacteriologo' },
      { to: '/pedidos-sedes', label: 'Pedidos sedes', icon: Building2, visible: p.viewSiteOrders },
    ],
  },
  {
    title: 'Calidad',
    items: [
      { to: '/reactivovigilancia', label: 'Reactivovigilancia', icon: ShieldAlert, visible: p.viewVigilance },
    ],
  },
  {
    title: 'Reportes',
    items: [
      {
        to: '/reportes',
        label: 'Reportes',
        icon: Download,
        visible: (role) => p.supplyReports(role) || p.auditReports(role),
      },
    ],
  },
  {
    title: 'Administración',
    items: [
      { to: '/admin/audit', label: 'Auditoría', icon: ScrollText, visible: p.viewAudit },
      { to: '/admin/usuarios', label: 'Usuarios', icon: Users, visible: p.manageUsers },
      { to: '/admin/configuracion', label: 'Configuración', icon: Cog, visible: p.settings },
    ],
  },
];

/** Migas de pan: grupo › opción del menú (› Detalle si la ruta va más allá). */
export function breadcrumbsFor(pathname: string): string[] {
  let best: { group: string; item: NavItem } | null = null;
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      const match = item.to === '/' ? pathname === '/' : pathname === item.to || pathname.startsWith(`${item.to}/`);
      if (match && (!best || item.to.length > best.item.to.length)) best = { group: group.title, item };
    }
  }
  if (!best) return [];
  const crumbs = [best.group, best.item.label];
  const rest = pathname.slice(best.item.to.length).split('/').filter(Boolean);
  if (rest.length) {
    const last = rest[rest.length - 1];
    const LABELS: Record<string, string> = { nuevo: 'Nuevo', new: 'Nuevo', editar: 'Editar', edit: 'Editar', receta: 'Receta', incidentes: 'Incidentes' };
    crumbs.push(LABELS[last] ?? 'Detalle');
  }
  return crumbs;
}

interface SidebarProps {
  /** Móvil y tableta: el menú completo se abre como panel sobre el contenido */
  mobileOpen: boolean;
  onClose: () => void;
  /** Escritorio: menú angosto (solo íconos) */
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

const GROUPS_KEY = 'vitalab_nav_closed_groups';

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

function readClosedGroups(): string[] {
  try {
    return JSON.parse(localStorage.getItem(GROUPS_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export default function Sidebar({ mobileOpen, onClose, collapsed, onToggleCollapsed }: SidebarProps) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const showAlerts = p.viewInventory(user?.role);
  const { data: activeAlerts } = useActiveAlertCount(showAlerts);
  // Solicitudes de reactivos pendientes: para quien entrega (bodega) y para el bacteriólogo (las suyas)
  const showRequests = p.viewRequests(user?.role) && (p.deliverReagents(user?.role) || user?.role === 'bacteriologo');
  const { data: openNotices } = useQuery({
    queryKey: ['notices', 'open-count'],
    queryFn: async () => (await noticeService.openCount()).data,
    enabled: p.viewNotices(user?.role),
    refetchInterval: 60_000,
  });
  const { data: pendingRequests } = useQuery({
    queryKey: ['requests', 'pending-count'],
    queryFn: async () => (await requestService.pendingCount()).data.pending,
    enabled: showRequests,
    refetchInterval: 60_000,
  });
  const { data: supportCount } = useQuery({
    queryKey: ['support', 'count'],
    queryFn: async () => (await supportService.count()).data.count,
    refetchInterval: 60_000,
  });
  const [closedGroups, setClosedGroups] = useState<string[]>(readClosedGroups);

  const isTablet = useMediaQuery('(min-width: 768px) and (max-width: 1023px)');
  // Angosto (solo íconos): tableta siempre y escritorio si el usuario lo contrajo. El panel móvil va completo.
  // Clases literales (Tailwind no detecta clases armadas en tiempo de ejecución).
  const hideNarrow = mobileOpen ? '' : clsx('md:sr-only', !collapsed && 'lg:not-sr-only');
  const isRail = !mobileOpen && (collapsed || isTablet);

  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.visible || item.visible(user?.role)),
  })).filter((group) => group.items.length > 0);

  const toggleGroup = (title: string) =>
    setClosedGroups((prev) => {
      const next = prev.includes(title) ? prev.filter((t) => t !== title) : [...prev, title];
      try {
        localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
      } catch {
        /* sin almacenamiento: solo dura la sesión */
      }
      return next;
    });

  const isActiveIn = (items: NavItem[]) =>
    items.some((i) => (i.to === '/' ? pathname === '/' : pathname === i.to || pathname.startsWith(`${i.to}/`)));

  return (
    <>
      {mobileOpen && <div className="fixed inset-0 z-30 animate-fade-in bg-slate-900/50 lg:hidden" onClick={onClose} aria-hidden />}
      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-40 flex w-sidebar flex-col bg-gradient-to-b from-brand to-brand-dark text-white shadow-xl',
          'transition-[width,transform] duration-300 ease-in-out print:hidden',
          mobileOpen ? 'translate-x-0' : clsx('-translate-x-full md:translate-x-0 md:w-rail', collapsed ? 'lg:w-rail' : 'lg:w-sidebar'),
        )}
        aria-label="Navegación principal"
      >
        {/* Logo */}
        <div className={clsx('flex h-16 shrink-0 items-center gap-3 border-b border-white/10 px-5', !mobileOpen && clsx('md:justify-center md:px-0', !collapsed && 'lg:justify-start lg:px-5'))}>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/20">
            <FlaskConical className="h-5 w-5 text-white" aria-hidden />
          </div>
          <div className={clsx('min-w-0 flex-1 leading-tight', hideNarrow)}>
            <p className="text-lg font-bold tracking-tight text-white">RehabLab</p>
            <p className="text-xs text-white/70">Laboratorio Clínico</p>
          </div>
          {mobileOpen && (
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white/80 hover:bg-white/10 hover:text-white" aria-label="Cerrar menú">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Navegación */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden py-3 [scrollbar-color:rgba(255,255,255,0.2)_transparent] [scrollbar-width:thin]">
          {groups.map((group, gi) => {
            const open = isRail || !closedGroups.includes(group.title) || isActiveIn(group.items);
            const panelId = `nav-group-${gi}`;
            return (
              <div key={group.title} className={clsx(gi > 0 && 'mt-2 border-t border-white/10 pt-2')}>
                <button
                  type="button"
                  onClick={() => toggleGroup(group.title)}
                  aria-expanded={open}
                  aria-controls={panelId}
                  className={clsx(
                    'flex w-full items-center justify-between px-5 py-1.5 text-xs font-semibold text-white/60 transition-colors hover:text-white/90',
                    // hidden en vez de sr-only: not-sr-only quitaría el padding
                    !mobileOpen && clsx('md:hidden', !collapsed && 'lg:flex'),
                  )}
                >
                  {group.title}
                  <ChevronDown className={clsx('h-3.5 w-3.5 transition-transform duration-300', !open && '-rotate-90')} aria-hidden />
                </button>
                <div
                  id={panelId}
                  className="overflow-hidden transition-[max-height] duration-300 ease-in-out"
                  style={{ maxHeight: open ? group.items.length * 48 : 0 }}
                >
                  {group.items.map(({ to, label, icon: Icon, end }) => (
                    <NavLink
                      key={to}
                      to={to}
                      end={end}
                      onClick={onClose}
                      title={isRail ? label : undefined}
                      tabIndex={open ? undefined : -1}
                      className={({ isActive }) =>
                        clsx(
                          'relative mr-3 flex items-center gap-3 rounded-r-lg border-l-[3px] py-2.5 pl-[17px] pr-3 text-sm transition-colors duration-150',
                          !mobileOpen &&
                            clsx(
                              'md:mr-0 md:justify-center md:rounded-none md:pl-0 md:pr-0',
                              !collapsed && 'lg:mr-3 lg:justify-start lg:rounded-r-lg lg:pl-[17px] lg:pr-3',
                            ),
                          isActive
                            ? 'border-accent bg-white/15 font-semibold text-white'
                            : 'border-transparent text-white/80 hover:border-accent hover:bg-white/10 hover:text-white',
                        )
                      }
                    >
                      <Icon className="h-5 w-5 shrink-0 opacity-90" aria-hidden />
                      <span className={clsx('flex-1 truncate', hideNarrow)}>{label}</span>
                      {to === '/avisos' && !!openNotices?.open && (
                        <span
                          className={clsx(
                            'rounded-full px-2 py-0.5 text-xs font-semibold text-white',
                            openNotices.important ? 'bg-danger-500' : 'bg-warning-500',
                            !mobileOpen && clsx('md:absolute md:right-2 md:top-1 md:px-1.5 md:text-[10px]', !collapsed && 'lg:static lg:px-2 lg:text-xs'),
                          )}
                          aria-label={`${openNotices.open} avisos abiertos${openNotices.important ? `, ${openNotices.important} importantes` : ''}`}
                        >
                          {openNotices.open}
                        </span>
                      )}
                      {to === '/bodega/solicitudes' && !!pendingRequests && (
                        <span
                          className={clsx(
                            'rounded-full bg-warning-500 px-2 py-0.5 text-xs font-semibold text-white',
                            !mobileOpen && clsx('md:absolute md:right-2 md:top-1 md:px-1.5 md:text-[10px]', !collapsed && 'lg:static lg:px-2 lg:text-xs'),
                          )}
                          aria-label={`${pendingRequests} solicitudes por entregar`}
                        >
                          {pendingRequests}
                        </span>
                      )}
                      {to === '/alertas' && !!activeAlerts && (
                        <span
                          className={clsx(
                            'rounded-full bg-danger-500 px-2 py-0.5 text-xs font-semibold text-white',
                            !mobileOpen && clsx('md:absolute md:right-2 md:top-1 md:px-1.5 md:text-[10px]', !collapsed && 'lg:static lg:px-2 lg:text-xs'),
                          )}
                          aria-label={`${activeAlerts} alertas activas`}
                        >
                          {activeAlerts}
                        </span>
                      )}
                      {to === '/soporte' && !!supportCount && (
                        <span
                          className={clsx(
                            'rounded-full bg-primary-600 px-2 py-0.5 text-xs font-semibold text-white',
                            !mobileOpen && clsx('md:absolute md:right-2 md:top-1 md:px-1.5 md:text-[10px]', !collapsed && 'lg:static lg:px-2 lg:text-xs'),
                          )}
                          aria-label={`${supportCount} tickets pendientes`}
                        >
                          {supportCount}
                        </span>
                      )}
                    </NavLink>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Pie */}
        <div className="shrink-0 border-t border-white/10 p-3">
          <p className={clsx('mb-2 px-2 text-[11px] leading-snug text-white/50', !mobileOpen && clsx('md:hidden', !collapsed && 'lg:block'))}>Rehabilitar Laboratorio Clínico S.A.S.</p>
          {!mobileOpen && (
            <button
              type="button"
              onClick={onToggleCollapsed}
              className={clsx(
                'hidden w-full items-center gap-3 rounded-lg px-2 py-2 text-sm text-white/80 transition-colors hover:bg-white/10 hover:text-white md:flex',
                clsx('md:justify-center', !collapsed && 'lg:justify-start'),
              )}
              aria-label={isTablet ? 'Abrir menú completo' : collapsed ? 'Expandir menú' : 'Contraer menú'}
              title={isTablet ? 'Abrir menú completo' : collapsed ? 'Expandir menú' : 'Contraer menú'}
            >
              {collapsed || isTablet ? <PanelLeftOpen className="h-5 w-5 shrink-0" aria-hidden /> : <PanelLeftClose className="h-5 w-5 shrink-0" aria-hidden />}
              <span className={hideNarrow}>{collapsed ? 'Expandir menú' : 'Contraer menú'}</span>
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
