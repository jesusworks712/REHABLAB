/**
 * Qué roles pueden hacer qué. Refleja backend/app/api/deps.py; el backend
 * siempre valida, esto solo oculta menús y botones que el usuario no podría usar.
 */
import type { AuditCategory, UserRole } from '@/types';

type Check = (role: UserRole | undefined) => boolean;
const can = (...roles: UserRole[]): Check => (role) => !!role && roles.includes(role);
const everyone: Check = (role) => !!role;
/** Todos menos el bacteriólogo, que solo usa su Kardex personal */
const staff: Check = (role) => !!role && role !== 'bacteriologo';

export const permissions = {
  viewDashboard: can('admin', 'coordinador', 'gerencia'),
  /** Inventario, productos, alertas, procedimientos: todos menos bacteriólogo */
  viewInventory: staff,
  // Productos y lotes: CRUD admin y coordinador; los demás los ven
  editProducts: can('admin', 'coordinador'),
  deleteProducts: can('admin', 'coordinador'),
  bulkImport: can('admin', 'coordinador'),
  /** Entradas de inventario (lote nuevo o sobre uno existente) */
  registerLots: can('admin', 'coordinador', 'auxiliar'),
  registerExits: can('admin', 'coordinador', 'auxiliar'),
  registerAdjustments: can('admin', 'coordinador'),
  transfers: can('admin', 'coordinador', 'auxiliar'),
  manageAlerts: can('admin', 'coordinador', 'compras', 'auxiliar'),
  editCosting: can('admin', 'coordinador'),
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
  kardex: can('admin', 'coordinador', 'bacteriologo'),
  superviseKardex: can('admin', 'coordinador'),
  // Producción, estadística y conciliación
  production: can('admin', 'coordinador'),
  viewProduction: can('admin', 'coordinador', 'gerencia', 'auditor', 'compras'),
  periods: can('admin', 'coordinador'),
  reopenPeriod: can('admin'),
  // Proveedores
  viewSuppliers: can('admin', 'coordinador', 'compras', 'gerencia', 'auditor'),
  editSuppliers: can('admin', 'coordinador', 'compras'),
  reportIncidents: can('admin', 'coordinador', 'compras', 'auxiliar'),
  resolveIncidents: can('admin', 'coordinador', 'compras'),
  // Pedidos
  viewOrders: can('admin', 'coordinador', 'compras', 'gerencia', 'auditor', 'auxiliar'),
  editOrders: can('admin', 'coordinador', 'compras'),
  approveOrders: can('admin', 'coordinador'),
  receiveOrders: can('admin', 'coordinador', 'auxiliar'),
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
      return '/productos';
    case 'compras':
      return '/orders';
    case 'auditor':
      return '/admin/audit';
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
};
