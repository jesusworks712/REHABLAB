/**
 * Qué roles pueden hacer qué. Refleja backend/app/api/deps.py; el backend
 * siempre valida, esto solo oculta menús y botones que el usuario no podría usar.
 */
import type { AuditCategory, UserRole } from '@/types';

type Check = (role: UserRole | undefined) => boolean;
const can = (...roles: UserRole[]): Check => (role) => !!role && roles.includes(role);
const everyone: Check = (role) => !!role;
/** Todos menos el bacteriólogo y el visor_bodega (acceso restringido a bodega/temperaturas) */
const staff: Check = (role) => !!role && role !== 'bacteriologo' && role !== 'visor_bodega';

export const permissions = {
  viewDashboard: can('admin', 'coordinador', 'gerencia', 'auxiliar', 'estadistica'),
  /** Mapa del sistema; con nombres de persona solo admin y auditor (el resto, agregado por rol) */
  viewMap: can('admin', 'coordinador', 'gerencia', 'auditor', 'auxiliar'),
  mapPersons: can('admin', 'auditor'),
  /** Inventario, productos, alertas, procedimientos: todos menos bacteriólogo */
  viewInventory: staff,
  // Productos y lotes: CRUD admin y coordinador; los demás los ven
  editProducts: can('admin', 'coordinador', 'auxiliar'),
  quickEditProducts: can('admin', 'coordinador', 'auxiliar'),
  deleteProducts: can('admin', 'coordinador'),
  bulkImport: can('admin', 'coordinador'),
  /** Entradas de inventario (lote nuevo o sobre uno existente) */
  registerLots: can('admin', 'coordinador', 'auxiliar'),
  registerExits: can('admin', 'coordinador', 'auxiliar'),
  registerAdjustments: can('admin', 'coordinador'),
  transfers: can('admin', 'coordinador', 'auxiliar'),
  /** Conteo físico mensual: lo registra quien mueve inventario y estadística (Elizabeth cuenta con Jair); el ajuste lo aplica admin o coordinador */
  physicalCount: can('admin', 'coordinador', 'auxiliar'),
  adjustCount: can('admin', 'coordinador'),
  manageAlerts: can('admin', 'coordinador', 'compras', 'auxiliar'),
  editCosting: can('admin', 'coordinador'),
  editRecipes: can('admin', 'coordinador', 'auxiliar'),
  viewOverhead: can('admin', 'coordinador', 'gerencia', 'auditor'),
  /** Márgenes, rentabilidad por EPS y tendencias financieras */
  viewFinance: can('admin', 'coordinador', 'gerencia', 'auditor'),
  viewContracts: can('admin', 'coordinador', 'compras', 'gerencia', 'auditor'),
  editContracts: can('admin', 'coordinador'),
  /** Reportes gerenciales; compras ve además los de abastecimiento */
  operationalReports: can('admin', 'coordinador', 'gerencia', 'auditor'),
  supplyReports: can('admin', 'coordinador', 'gerencia', 'auditor', 'compras'),
  auditReports: can('admin', 'coordinador', 'gerencia', 'auditor'),
  registerExams: can('admin', 'coordinador', 'auxiliar'),
  /** Historial de exámenes; el auxiliar solo ve los que él registró */
  viewExamHistory: can('admin', 'coordinador', 'gerencia', 'auditor', 'auxiliar'),
  // Kardex personal
  /** Registrar y anular en el Kardex */
  kardex: can('admin', 'coordinador', 'bacteriologo'),
  /** Ver Kardex; la bodega (auxiliar) consulta el de los bacteriólogos sin modificarlo (Dra. Pilar) */
  viewKardex: can('admin', 'coordinador', 'bacteriologo', 'auxiliar'),
  superviseKardex: can('admin', 'coordinador', 'auxiliar'),
  // Bodega (014): solicitudes de reactivos y temperaturas (igual que deps.py)
  requestReagents: can('admin', 'coordinador', 'bacteriologo'),
  deliverReagents: can('admin', 'coordinador', 'auxiliar'),
  viewWarehouseKardex: can('admin', 'coordinador', 'auxiliar', 'visor_bodega'),
  viewRequests: can('admin', 'coordinador', 'auxiliar', 'bacteriologo', 'gerencia', 'auditor'),
  viewTemperatures: can('admin', 'coordinador', 'auxiliar', 'compras', 'gerencia', 'auditor', 'estadistica', 'visor_bodega'),
  recordTemperatures: can('admin', 'coordinador', 'auxiliar'),
  correctTemperatures: can('admin', 'coordinador'),
  // Avisos y facturas (migración 015)
  viewNotices: can('admin', 'coordinador', 'auxiliar', 'bacteriologo', 'estadistica', 'compras'),
  noticeRunningOut: can('admin', 'coordinador', 'bacteriologo'),
  noticeMissing: can('admin', 'coordinador', 'auxiliar'),
  uploadInvoices: can('admin', 'coordinador', 'auxiliar'),
  // Producción, estadística y conciliación
  production: can('admin', 'coordinador'),
  viewProduction: can('admin', 'coordinador', 'gerencia', 'auditor', 'compras', 'estadistica'),
  /** Estadística de pedido, PORTAFOLIO y plan de compras: además bodega y bacteriólogos (solo consulta) */
  viewStatistics: can('admin', 'coordinador', 'gerencia', 'auditor', 'compras', 'estadistica', 'auxiliar', 'bacteriologo'),
  /** Subir los informes de estadística de Enterprise (migración 009) */
  importEnterprise: can('admin', 'coordinador', 'estadistica'),
  /** Calcular la estadística de pedido por reactivo */
  calculateStatistics: can('admin', 'coordinador', 'estadistica'),
  periods: can('admin', 'coordinador'),
  reopenPeriod: can('admin'),
  // Proveedores
  viewSuppliers: can('admin', 'coordinador', 'compras', 'gerencia', 'auditor', 'estadistica', 'auxiliar'),
  editSuppliers: can('admin', 'coordinador', 'compras', 'auxiliar'),
  reportIncidents: can('admin', 'coordinador', 'compras', 'auxiliar'),
  resolveIncidents: can('admin', 'coordinador', 'compras'),
  // Pedidos
  viewOrders: can('admin', 'coordinador', 'compras', 'gerencia', 'auditor', 'auxiliar', 'estadistica', 'bacteriologo'),
  /** Crear pedidos en borrador; estadística (Elizabeth) los arma y coordinación los aprueba */
  editOrders: can('admin', 'coordinador', 'compras', 'estadistica', 'auxiliar'),
  approveOrders: can('admin', 'coordinador'),
  receiveOrders: can('admin', 'coordinador', 'auxiliar'),
  // Pedido por sección (migración 016): bacteriólogo crea, bodega revisa, estadística consolida
  viewSectionOrders: can('admin', 'coordinador', 'bacteriologo', 'auxiliar', 'estadistica', 'compras', 'gerencia', 'auditor'),
  createSectionOrder: can('admin', 'coordinador', 'bacteriologo'),
  reviewSectionOrder: can('admin', 'coordinador', 'auxiliar'),
  consolidateSectionOrder: can('admin', 'coordinador', 'estadistica'),
  // Pedidos a sedes (migración 033): Jair (auxiliar) arma los pedidos; los ve coordinación
  siteOrders: {
    view: can('admin', 'coordinador', 'auxiliar', 'compras', 'gerencia', 'auditor'),
    edit: can('admin', 'coordinador', 'auxiliar'),
  },
  viewSiteOrders: can('admin', 'coordinador', 'auxiliar', 'compras', 'gerencia', 'auditor'),
  editSiteOrders: can('admin', 'coordinador', 'auxiliar'),
  // Reactivovigilancia (migración 016)
  viewVigilance: can('admin', 'coordinador', 'bacteriologo', 'auxiliar', 'gerencia', 'auditor'),
  registerVigilance: can('admin', 'coordinador', 'bacteriologo', 'auxiliar'),
  manageVigilance: can('admin', 'coordinador'),
  // Administración
  viewAudit: can('admin', 'auditor'),
  settings: can('admin', 'coordinador'),
  manageUsers: can('admin'),
  everyone,
};

/** Página de inicio según el rol (los que no ven el dashboard). */
export function homePath(role: UserRole | undefined): string {
  switch (role) {
    case 'bacteriologo':
      return '/kardex';
    case 'auxiliar':
      return '/';
    case 'visor_bodega':
      return '/bodega/kardex';
    case 'compras':
      return '/orders';
    case 'auditor':
      return '/admin/audit';
    case 'estadistica':
      return '/';
    default:
      return '/';
  }
}

/** Categorías de auditoría por rol (igual que audit_service.ALCANCE_POR_ROL). */
export const AUDIT_SCOPE: Partial<Record<UserRole, AuditCategory[] | 'all'>> = {
  admin: 'all',
  auditor: 'all',
};

export function canAuditCategory(role: UserRole | undefined, category: AuditCategory): boolean {
  const scope = role ? AUDIT_SCOPE[role] : undefined;
  return scope === 'all' || (!!scope && scope.includes(category));
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  coordinador: 'Coordinación',
  auxiliar: 'Auxiliar',
  compras: 'Compras',
  gerencia: 'Gerencia',
  auditor: 'Auditoría',
  bacteriologo: 'Bacteriólogo(a)',
  estadistica: 'Estadística',
  visor_bodega: 'Visor bodega',
};
