import { Suspense, useEffect, useRef, useState } from 'react';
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

/** Ayuda contextual: cambia según la página y el rol del usuario. */

import type { UserRole } from '@/types';

type HelpEntry = { title: string; tips: string[] };

const GENERAL_TIPS: string[] = [
  'La búsqueda lleva a reactivos, lotes o procedimientos con el texto ya filtrado.',
  'La campana muestra las alertas activas (vencimientos, stock, INVIMA y contratos).',
  'Contrae el menú con el botón de abajo a la izquierda.',
  'Si olvidaste tu contraseña, pídele al administrador que la restablezca.',
];

function contextHelp(path: string, role: UserRole | undefined): HelpEntry | null {
  if (path.startsWith('/productos'))
    return {
      title: '¿Qué es el módulo de productos?',
      tips:
        role === 'coordinador' || role === 'admin'
          ? [
              'Aquí está el catálogo completo de reactivos e insumos del laboratorio.',
              'Puedes agregar, editar o desactivar productos. Usa el lápiz rápido (⚡) para completar datos faltantes sin salir de la lista.',
              'El «stock útil» excluye lotes vencidos o que vencen en menos de 30 días.',
              'El estado (Óptimo, Bajo, Crítico) se calcula contra el stock mínimo que definas.',
              'INVIMA muestra si el registro sanitario está vigente, por vencer o vencido.',
              'Los productos sin sección, sin mínimo o sin código de referencia necesitan completarse para que los reportes y pedidos funcionen bien.',
            ]
          : role === 'estadistica'
            ? [
                'Aquí consultas el catálogo de reactivos e insumos del laboratorio.',
                'El «stock útil» excluye lotes vencidos o que vencen en menos de 30 días.',
                'Los productos sin código de referencia o sin sección pueden afectar la estadística de pedido y el plan de compras.',
                'No puedes editar productos, pero sí puedes avisar a la coordinadora si encuentras datos incompletos.',
              ]
            : [
                'Catálogo de reactivos e insumos del laboratorio.',
                'El «stock útil» excluye lotes vencidos o que vencen en menos de 30 días.',
                'El estado (Óptimo, Bajo, Crítico) se calcula contra el stock mínimo de cada producto.',
                'El semáforo INVIMA muestra si el registro sanitario está al día.',
              ],
    };
  if (path.startsWith('/movimientos'))
    return {
      title: '¿Qué son los movimientos?',
      tips: [
        'Cada fila es una entrada, salida o ajuste de inventario, con su lote, cantidad y valor.',
        'Incluye la bodega donde ocurrió, el proveedor del lote y la sección del producto.',
        'El documento de referencia indica el origen: un pedido (PO-…), una solicitud (SOL-…), un conteo (CONTEO-…) o un traslado.',
        'El motivo explica por qué se hizo el movimiento.',
        'Puedes filtrar por producto, tipo de movimiento y rango de fechas.',
        'Todas las horas están en hora de Colombia (Bogotá).',
      ],
    };
  if (path.startsWith('/lotes'))
    return {
      title: '¿Qué es el módulo de lotes?',
      tips:
        role === 'coordinador' || role === 'admin' || role === 'auxiliar'
          ? [
              'Cada fila es un lote físico: una compra con su número de lote, vencimiento y costo.',
              'El orden es FEFO: primero vence, primero sale. Los de arriba se consumen primero.',
              'El valor es cantidad × costo unitario. Si el costo dice $1, es un dato de relleno que necesita corregirse.',
              'Usa el botón ⚡ para completar datos faltantes: proveedor, costo real y factura.',
              'Los lotes que llegan por recepción de pedidos ya traen proveedor y costo automáticamente.',
              'Los colores del vencimiento: verde (> 1 año), amarillo (6–12 meses), rojo (< 6 meses), vencido.',
            ]
          : [
              'Cada fila es un lote físico con su número, vencimiento y costo unitario.',
              'El orden es FEFO: primero vence, primero sale.',
              'El valor es cantidad × costo unitario.',
              'Los colores muestran qué tan cerca está el vencimiento.',
              'Los lotes sin proveedor o con costo $1 son datos pendientes de completar.',
            ],
    };
  if (path.startsWith('/inventario/conteos'))
    return {
      title: '¿Qué es el conteo físico?',
      tips:
        role === 'coordinador' || role === 'admin'
          ? [
              'Cada conteo es una foto del inventario: se compara lo que dice el sistema con lo que hay físicamente.',
              'Al abrir un conteo se cargan todos los lotes con existencias en esa bodega o nevera.',
              'Jair o el auxiliar anota la cantidad real. Las filas amarillas son las que faltan por contar.',
              'Usa los filtros «Sin contar» y «Con diferencia» para ir directo a lo que importa.',
              'Cada diferencia (sobrante o faltante) debe justificarse antes de finalizar.',
              'Solo tú (coordinación) o el admin pueden aplicar los ajustes al inventario. El conteo no mueve nada por sí solo.',
            ]
          : [
              'Cada conteo compara lo que dice el sistema con lo que hay físicamente en la bodega o nevera.',
              'Anota la cantidad real de cada lote. Las filas amarillas son las que faltan por contar.',
              'Las diferencias se justifican (desperdicio, repetición, error, etc.) y coordinación decide si ajustar.',
              'El conteo del laboratorio se hace el último día de cada mes.',
            ],
    };
  if (path.startsWith('/inventario/semaforo'))
    return {
      title: '¿Qué es el semáforo de vencimientos?',
      tips: [
        'Muestra todos los lotes con existencias organizados por color según cuánto falta para que venzan.',
        'Verde: más de 1 año. Amarillo: 6 a 12 meses. Rojo: menos de 6 meses. Vencido: ya expiró.',
        'Los marcados con «etiquetar» cambiaron de color este mes o llegaron este mes: necesitan etiqueta nueva.',
        'La columna «Contado» es para escribir a mano cuando se imprime como hoja de conteo.',
        'Filtra por bodega o nevera para imprimir solo una ubicación.',
        'El valor en riesgo (rojo y vencido) muestra cuánto dinero puede perderse si no se gestiona.',
      ],
    };
  if (path.startsWith('/produccion/resumen'))
    return {
      title: '¿Qué es el resumen de producción?',
      tips:
        role === 'estadistica'
          ? [
              'Muestra cuántas pruebas se hicieron en el mes, desglosadas por sección, contrato y procedimiento.',
              'Los datos vienen del archivo de Enterprise que tú importas. Si no hay importación, usa los exámenes registrados manualmente.',
              'Los «Pendientes de validar» son CUPS que llegaron de Enterprise pero no están dados de alta en Procedimientos.',
              'Usa «Exportar a Excel» para descargar el detalle con costos e ingresos.',
              'La tendencia de 6 meses te muestra si la carga de trabajo sube o baja.',
            ]
          : [
              'Muestra cuántas pruebas se hicieron en el mes, desglosadas por sección, contrato y procedimiento.',
              'Si el mes tiene producción importada de Enterprise se usa esa; si no, los exámenes registrados en RehabLab.',
              'Los «Pendientes de validar» son CUPS que no están dados de alta en Procedimientos: hay que revisarlos.',
              'Usa «Exportar a Excel» para descargar el detalle del mes.',
              'La tendencia de 6 meses muestra la evolución de la carga de trabajo.',
            ],
    };
  if (path.startsWith('/produccion/cups'))
    return {
      title: '¿Qué es el catálogo de exámenes (CUPS)?',
      tips:
        role === 'estadistica'
          ? [
              'Aquí están todos los exámenes del laboratorio, identificados por su código CUPS colombiano.',
              'Los que dicen «Por revisar» fueron creados automáticamente al importar Enterprise y necesitan que coordinación confirme su sección y controles.',
              'Los que dicen «Sin receta» no se pueden incluir en el plan de compras: necesitan que les creen la receta de consumo.',
              'El campo «Controles / mes» son las pruebas de control de calidad que se hacen cada mes por examen.',
              'Puedes filtrar por sección o ver solo los que están por revisar.',
            ]
          : role === 'coordinador' || role === 'admin'
            ? [
                'Catálogo de exámenes del laboratorio por código CUPS colombiano.',
                'Los «Por revisar» los creó Enterprise: confirma su sección, controles por mes y receta.',
                'Los «Sin receta» no entran en el plan de compras ni en la estadística de pedido: usa el botón ⚡ para crearla.',
                'Puedes editar la sección y los controles directamente en la tabla.',
                'El botón «Marcar como revisados» los quita del filtro de pendientes.',
                'Completar las recetas faltantes es prioritario para que el plan de compras funcione correctamente.',
              ]
            : [
                'Catálogo de exámenes del laboratorio por código CUPS.',
                'Los marcados «Por revisar» fueron creados por Enterprise y necesitan validación.',
                'Los que dicen «Sin receta» aún no tienen la lista de insumos que consumen.',
              ],
    };
  if (path.startsWith('/produccion/portafolio'))
    return {
      title: '¿Qué es el portafolio?',
      tips:
        role === 'estadistica'
          ? [
              'El portafolio proyecta cuántas pruebas necesitará el laboratorio el próximo mes, examen por examen.',
              'Toma los últimos 5 meses de producción (Enterprise o registro manual), promedia los 3 con datos y agrega un 20 % de seguridad.',
              'El campo «Controles» son las pruebas de calidad mensuales de cada examen; puedes editarlos directamente en la tabla.',
              'El consumo total es lo que se debe cubrir para los próximos 37 días (1 mes + 1 semana).',
              'Los exámenes marcados «Se remite» se procesan en otro laboratorio: aparecen pero no suman consumo.',
              'Desde aquí puedes ir al «Plan de compras» para ver cuántos kits pedir de cada reactivo.',
              'Si no aparecen datos, importa los informes de Enterprise desde Producción → Enterprise.',
            ]
          : role === 'coordinador' || role === 'admin'
            ? [
                'El portafolio proyecta cuántas pruebas necesitará el laboratorio el próximo mes, examen por examen.',
                'Usa los últimos 5 meses de producción, promedia los 3 con datos y agrega un 20 % de seguridad + controles de calidad.',
                'El consumo total es lo que se debe cubrir para 37 días (1 mes + 1 semana de respaldo).',
                'Puedes editar los controles de calidad directamente en la tabla.',
                'Los exámenes que «se remiten» a otro laboratorio no suman consumo.',
                'El enlace «Plan de compras» traduce este consumo en kits a pedir por reactivo.',
                'Exporta a Excel para compartir con proveedores o para la Dra. Pilar.',
              ]
            : [
                'El portafolio proyecta cuántas pruebas necesitará el laboratorio el próximo mes.',
                'Toma la producción real de los meses anteriores, promedia y agrega un margen de seguridad.',
                'El consumo total incluye pruebas de pacientes + controles de calidad para 37 días.',
                'Los exámenes que «se remiten» se procesan fuera del laboratorio y no suman consumo.',
              ],
    };
  if (path.startsWith('/produccion/plan-compras'))
    return {
      title: '¿Qué es el plan de compras?',
      tips:
        role === 'estadistica'
          ? [
              'Traduce el portafolio en una lista de reactivos a pedir, con la cantidad de kits necesarios.',
              'Calcula: pruebas proyectadas − stock útil disponible − lo ya pedido = kits a pedir.',
              'Los marcados «Urgente» tienen menos de 15 días de cobertura: hay que pedir ya.',
              'Si varios exámenes usan el mismo reactivo, el stock es compartido y se calcula una sola vez.',
              'El botón «Generar pedido» crea borradores de orden de compra agrupados por proveedor.',
              'Los productos sin receta o sin rendimiento aparecen como «Pendiente de validar».',
            ]
          : role === 'coordinador' || role === 'admin'
            ? [
                'Traduce el portafolio en una lista de reactivos a pedir, con la cantidad de kits necesarios.',
                'Resta el stock útil y lo que ya está en pedidos abiertos para no pedir de más.',
                'Los marcados «Urgente» tienen menos de 15 días de cobertura.',
                'Si varios exámenes usan el mismo reactivo, el stock se suma una sola vez.',
                'El botón «Generar pedido» crea borradores agrupados por proveedor para aprobar.',
              ]
            : [
                'El plan de compras muestra cuántos kits de cada reactivo necesita el laboratorio.',
                'Se calcula a partir del portafolio: pruebas proyectadas menos lo que ya hay en stock.',
                'Los productos «Urgente» tienen menos de 15 días de existencias.',
              ],
    };
  if (path.startsWith('/conciliacion'))
    return {
      title: '¿Qué es la conciliación mensual?',
      tips:
        role === 'coordinador' || role === 'admin'
          ? [
              'Compara lo que se debió gastar (producción × receta) contra lo que realmente salió del inventario.',
              'Diferencia positiva = se gastó más de lo esperado (desperdicio, repeticiones). Negativa = se gastó menos.',
              'La tolerancia es ±5 %. Fuera de ella hay que justificar: desperdicio, calibración, control de calidad, repetición, error de registro.',
              'No ajusta inventario: solo documenta y explica las diferencias.',
              'Puedes regenerarla sin perder las justificaciones que ya se escribieron.',
              'El «Acta de hallazgos» genera un PDF con los productos que tuvieron diferencia, listo para firmas.',
              'Necesita producción del mes (Enterprise o registro manual) y que los exámenes tengan receta.',
            ]
          : role === 'estadistica'
            ? [
                'Compara el consumo esperado (según la producción importada y las recetas) contra las salidas reales del inventario.',
                'Los productos fuera de la tolerancia del 5 % deben justificarse.',
                'Si el mes no tiene producción importada de Enterprise, la conciliación no puede calcularse.',
                'Puedes ver el detalle pero no modificar las justificaciones.',
              ]
            : [
                'Compara lo que se debió gastar según la producción contra lo que realmente se consumió.',
                'Las diferencias mayores al 5 % requieren justificación (desperdicio, repetición, etc.).',
                'No ajusta inventario: solo documenta las diferencias encontradas.',
              ],
    };
  if (path.startsWith('/procedimientos'))
    return {
      title: '¿Qué es el módulo de procedimientos?',
      tips:
        role === 'coordinador' || role === 'admin'
          ? [
              'Catálogo de exámenes del laboratorio por código CUPS colombiano.',
              'Cada procedimiento tiene una receta: la lista de insumos que se gastan al realizarlo.',
              'Los que dicen «Sin receta» no entran en el plan de compras, la estadística de pedido ni la conciliación.',
              'El costo estimado se calcula desde la receta: insumos directos + mano de obra + costos indirectos.',
              'Usa el botón ⚡ para crear la receta directamente, o el lápiz para editarla.',
              'Completar las recetas faltantes es prioritario para que la planificación de compras funcione.',
              'Desde aquí puedes crear procedimientos nuevos con el botón «Nuevo procedimiento».',
            ]
          : role === 'estadistica'
            ? [
                'Catálogo de exámenes del laboratorio por código CUPS colombiano.',
                'Los que dicen «Sin receta» no se pueden incluir en el plan de compras ni en la estadística de pedido.',
                'El costo estimado viene de la receta de consumo de cada examen.',
                'No puedes editar recetas, pero sí identificar cuáles faltan para avisarle a la coordinadora.',
              ]
            : [
                'Catálogo de exámenes del laboratorio con su código CUPS y costo estimado.',
                'El costo estimado se calcula desde la receta de insumos de cada examen.',
                'Los que dicen «Sin receta» aún no tienen la lista de insumos configurada.',
              ],
    };
  if (path.startsWith('/avisos'))
    return {
      title: '¿Qué son los avisos?',
      tips:
        role === 'bacteriologo'
          ? [
              'Aquí avisas a la bodega cuando un reactivo se está acabando.',
              'Escribe qué queda y para cuánto alcanza. No pide ni entrega nada: solo avisa.',
              'En «Enviados por mí» ves tus avisos y si ya fueron atendidos.',
            ]
          : role === 'auxiliar'
            ? [
                'Recibes los avisos de «se está acabando» de los bacteriólogos.',
                'Si confirmas que hace falta pedir, usa «Pasar a coordinación y estadística» para escalar.',
                'También puedes crear un aviso de «Hace falta pedir» directamente.',
                'Cuando subes una factura se crea un aviso automático para coordinación y estadística.',
              ]
            : role === 'estadistica'
              ? [
                  'Recibes dos tipos de avisos: «Hace falta pedir» (de la bodega) y «Factura recibida».',
                  'Los avisos de faltante te ayudan a tenerlo en cuenta al armar el próximo pedido.',
                  'Puedes descargar la factura directamente desde la tarjeta del aviso.',
                  'Marca como «atendido» cuando ya tomaste nota o descargaste lo que necesitabas.',
                ]
              : [
                  'Los avisos registran lo que antes se decía de palabra en el laboratorio.',
                  '«Se está acabando»: el bacteriólogo le avisa a la bodega.',
                  '«Hace falta pedir»: la bodega le avisa a coordinación y estadística.',
                  '«Factura recibida»: aviso automático cuando la bodega sube una factura.',
                  'Cada aviso queda abierto hasta que el destinatario lo marca como atendido.',
                ],
    };
  return null;
}

function HelpButton() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const { user } = useAuth();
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

  const ctx = contextHelp(pathname, user?.role);

  return (
    <div ref={ref} className="relative">
      <button type="button" className="btn-icon h-10 w-10" onClick={() => setOpen((o) => !o)} aria-label="Ayuda" title="Ayuda" aria-expanded={open}>
        <HelpCircle className="h-5 w-5" aria-hidden />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 animate-fade-in rounded-xl border border-line bg-white p-4 text-sm shadow-card-hover">
          {ctx && (
            <>
              <p className="font-semibold text-ink">{ctx.title}</p>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-muted marker:text-accent/40">
                {ctx.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
              <div className="my-3 border-t border-slate-100" />
            </>
          )}
          <p className={clsx('font-semibold text-ink', ctx && 'text-xs')}>Ayuda general</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-muted marker:text-slate-300">
            {GENERAL_TIPS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-400">RehabLab · Laboratorio Clínico</p>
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
                  <span className="absolute right-1 top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-danger-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white badge-pulse">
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
          <Suspense fallback={<div className="flex items-center justify-center py-20"><div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-accent" /></div>}>
            <div key={pathname} className="page-enter">
              <Outlet />
            </div>
          </Suspense>
        </main>
        <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      </div>
    </div>
  );
}
