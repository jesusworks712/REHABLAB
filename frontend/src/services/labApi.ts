/**
 * Cliente HTTP de los módulos del flujo del laboratorio: Kardex, períodos, producción,
 * estadística, conciliación, traslados, equipos, carga masiva, usuarios, configuración
 * y reportes nuevos. Usa la misma instancia (token, errores) que services/api.ts.
 */

import api, { downloadFile } from './api';

import type {
  AdminUser,
  AdminUserInput,
  Bacteriologist,
  BulkResult,
  BulkType,
  CostPerTest,
  CurrentPeriod,
  Equipment,
  EquipmentInput,
  FpiReport,
  GenerateResult,
  JustificationCategory,
  KardexEntryInput,
  KardexGrid,
  KardexLot,
  KardexProduct,
  KardexRecon,
  Parameter,
  Period,
  PhysicalCount,
  PhysicalCountItemInput,
  PhysicalCountListItem,
  PhysicalCountStatus,
  ProductionImportResult,
  ProductionImportRow,
  ProductionPreview,
  ProductionSummary,
  ProductionTrendPoint,
  Reconciliation,
  ReconRow,
  SectionConfig,
  SectionConsumption,
  Statistics,
  StockValuation,
  SuggestedOrderInput,
  Transfer,
  TransferInput,
  TransferStatus,
  CrossFlowReport,
} from '@/types';

/** La instancia manda JSON por defecto; axios convertiría el FormData a JSON si no se cambia. */
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };

function form(file: File, fields: Record<string, string | number | boolean>): FormData {
  const data = new FormData();
  data.append('file', file);
  Object.entries(fields).forEach(([k, v]) => data.append(k, String(v)));
  return data;
}

export const kardexService = {
  grid: (params: { year?: number; month?: number; product_id?: number; user_id?: string }) =>
    api.get<KardexGrid>('/kardex/my-entries', { params }),
  products: (user_id?: string) => api.get<KardexProduct[]>('/kardex/products', { params: { user_id } }),
  lots: (productId: number) => api.get<KardexLot[]>(`/kardex/products/${productId}/lots`),
  create: (data: KardexEntryInput) => api.post<{ id: number }>('/kardex/entry', data),
  void: (id: number, reason: string) => api.post(`/kardex/entries/${id}/void`, { reason }),
  bacteriologists: () => api.get<Bacteriologist[]>('/kardex/bacteriologists'),
  /** Excel Kardex Específico por bacteriólogo (AD-LAB-FOK-01) */
  exportExcel: (params: { year: number; month: number; user_id?: string }) =>
    downloadFile('/kardex/export', params, `kardex_${params.year}-${String(params.month).padStart(2, '0')}.xlsx`),
  /** Excel Kardex Condensado por sección (todos los bacteriólogos, para contabilidad) */
  exportExcelCondensado: (year: number, month: number) =>
    downloadFile('/kardex/export-condensado', { year, month }, `kardex_condensado_${year}-${String(month).padStart(2, '0')}.xlsx`),
  reconciliation: (year: number, month: number) => api.get<KardexRecon>(`/kardex/reconciliation/${month}/${year}`),
};

export const periodService = {
  list: () => api.get<Period[]>('/periods/'),
  current: () => api.get<CurrentPeriod>('/periods/current'),
  close: (year: number, month: number) => api.post<Period>(`/periods/close/${year}/${month}`),
  reopen: (year: number, month: number, reason: string) => api.post<Period>(`/periods/reopen/${year}/${month}`, { reason }),
};

export const productionService = {
  preview: (file: File, year: number, month: number) =>
    api.post<ProductionPreview>('/production/import/preview', form(file, { year, month }), MULTIPART),
  import: (file: File, year: number, month: number, replace: boolean) =>
    api.post<ProductionImportResult>('/production/import', form(file, { year, month, replace }), MULTIPART),
  imports: () => api.get<ProductionImportRow[]>('/production/imports'),
  summary: (year: number, month: number) => api.get<ProductionSummary>(`/production/summary/${year}/${month}`),
  trend: (months = 6) => api.get<ProductionTrendPoint[]>('/production/trend', { params: { months } }),
  statistics: (period: string) => api.get<Statistics>('/production/statistics', { params: { period } }),
  calculate: (year: number, month: number) => api.post<Statistics>(`/production/calculate-statistics/${year}/${month}`),
  template: () => downloadFile('/production/template', {}, 'plantilla_produccion.xlsx'),
  generateOrder: (data: SuggestedOrderInput) => api.post<GenerateResult>('/purchase-orders/generate-suggested', data),
};

export const reconciliationService = {
  get: (year: number, month: number) => api.get<Reconciliation>(`/reconciliation/${year}/${month}`),
  generate: (year: number, month: number) => api.post<Reconciliation>(`/reconciliation/generate/${year}/${month}`),
  justify: (id: number, category: JustificationCategory, justification: string) =>
    api.put<ReconRow>(`/reconciliation/${id}/justify`, { category, justification }),
};

export const physicalCountService = {
  list: (params: { warehouse_id?: number; status?: PhysicalCountStatus } = {}) =>
    api.get<PhysicalCountListItem[]>('/physical-counts/', { params }),
  get: (id: number) => api.get<PhysicalCount>(`/physical-counts/${id}`),
  open: (data: { warehouse_id: number; performed_date?: string; notes?: string | null }) =>
    api.post<PhysicalCount>('/physical-counts/', data),
  save: (id: number, items: PhysicalCountItemInput[]) => api.put<PhysicalCount>(`/physical-counts/${id}/items`, { items }),
  finish: (id: number) => api.post<PhysicalCount>(`/physical-counts/${id}/finish`),
  adjust: (itemId: number, reason: string) => api.post<PhysicalCount>(`/physical-counts/items/${itemId}/adjust`, { reason }),
  assignCategory: (itemId: number, sheet: string) =>
    api.post<{ ok: boolean; product_id: number; sheet: string }>(`/physical-counts/items/${itemId}/assign-category`, { sheet }),
  edit: (id: number, data: { performed_date?: string; notes?: string | null }) =>
    api.patch<PhysicalCount>(`/physical-counts/${id}`, data),
  delete: (id: number) => api.delete(`/physical-counts/${id}`),
};

export const transferService = {
  list: (status?: TransferStatus) => api.get<Transfer[]>('/transfers/', { params: { status } }),
  create: (data: TransferInput) => api.post<Transfer>('/transfers/', data),
  confirm: (id: number) => api.post<Transfer>(`/transfers/${id}/confirm`),
  reject: (id: number, reason: string) => api.post<Transfer>(`/transfers/${id}/reject`, { reason }),
};

export const equipmentService = {
  list: (section_id?: number) => api.get<Equipment[]>('/equipment/', { params: { section_id } }),
  create: (data: EquipmentInput) => api.post<Equipment>('/equipment/', data),
  update: (id: number, data: EquipmentInput) => api.put<Equipment>(`/equipment/${id}`, data),
};

export const bulkService = {
  upload: (type: BulkType, file: File, confirm: boolean) => api.post<BulkResult>(`/bulk/${type}`, form(file, { confirm }), MULTIPART),
  template: (type: BulkType) => downloadFile(`/bulk/template/${type}`, {}, `plantilla_${type}.xlsx`),
};

export const userAdminService = {
  list: () => api.get<AdminUser[]>('/users/'),
  create: (data: AdminUserInput) => api.post<AdminUser>('/users/', data),
  update: (id: string, data: AdminUserInput) => api.put<AdminUser>(`/users/${id}`, data),
  resetPassword: (id: string, new_password: string) => api.post(`/users/${id}/reset-password`, { new_password }),
};

export const settingsService = {
  sections: () => api.get<SectionConfig[]>('/settings/sections'),
  saveSection: (data: Partial<SectionConfig>, id?: number) =>
    id ? api.put(`/settings/sections/${id}`, data) : api.post('/settings/sections', data),
  saveWarehouse: (data: Record<string, unknown>, id?: number) =>
    id ? api.put(`/settings/warehouses/${id}`, data) : api.post('/settings/warehouses', data),
  saveUnit: (data: { name: string; abbreviation: string }, id?: number) =>
    id ? api.put(`/settings/units/${id}`, data) : api.post('/settings/units', data),
  parameters: () => api.get<Parameter[]>('/settings/parameters'),
  saveParameter: (key: string, value: string) => api.put<Parameter>(`/settings/parameters/${key}`, { value }),
};

export const labReportService = {
  fpi: (year: number, month: number) => api.get<FpiReport>(`/reports/fpi/${year}/${month}`),
  fpiExcel: (year: number, month: number) => downloadFile(`/reports/fpi/${year}/${month}`, { format: 'xlsx' }, 'informe_fpi.xlsx'),
  costPerTest: (section_id?: number) => api.get<CostPerTest>('/reports/cost-per-test', { params: { section_id } }),
  costPerTestExcel: (section_id?: number) =>
    downloadFile('/reports/cost-per-test', { section_id, format: 'xlsx' }, 'costo_por_prueba.xlsx'),
  consumption: (year: number, month: number) => api.get<SectionConsumption>(`/reports/consumption-by-section/${year}/${month}`),
  consumptionExcel: (year: number, month: number) =>
    downloadFile(`/reports/consumption-by-section/${year}/${month}`, { format: 'xlsx' }, 'consumo_por_seccion.xlsx'),
  valuation: () => api.get<StockValuation>('/reports/stock-valuation'),
  valuationExcel: () => downloadFile('/reports/stock-valuation', { format: 'xlsx' }, 'valorizacion_proveedor.xlsx'),
  auditTrail: (params: { start_date?: string; end_date?: string; q?: string }) =>
    downloadFile('/reports/audit-trail', params, 'auditoria.xlsx'),
  crossFlow: (year: number, month: number, section_id?: number) =>
    api.get<CrossFlowReport>(`/reports/cross-flow/${year}/${month}`, { params: { section_id } }),
  crossFlowExcel: (year: number, month: number, section_id?: number) =>
    downloadFile(`/reports/cross-flow/${year}/${month}`, { section_id, format: 'xlsx' }, `flujo_cruzado_${year}_${String(month).padStart(2,'0')}.xlsx`),
};
