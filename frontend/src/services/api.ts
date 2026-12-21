/**
 * Cliente HTTP para la API de RehabLab.
 * Maneja autenticación y errores de forma centralizada.
 */

import axios from 'axios';

import type {
  Alert,
  AlertGenerationResult,
  AlertListParams,
  AlertSummary,
  Contract,
  ContractDetail,
  ContractInput,
  ContractListItem,
  ContractProfitability,
  ContractRate,
  ContractStatus,
  CostDistribution,
  CostBreakdown,
  CostingSettings,
  CurrentStock,
  DashboardOverview,
  ExpiringLot,
  ManagementKPIs,
  MonthPoint,
  EpsReport,
  ExamBatchResult,
  ExamDetail,
  ExamHistoryParams,
  ExamPreview,
  MonthlyComparison,
  ProcedureLogInput,
  ProductionReport,
  SupplyConsumptionReport,
  ExamInput,
  ExamLog,
  OverheadCost,
  OverheadInput,
  Procedure,
  ProcedureDetail,
  ProcedureInput,
  ProcedureListItem,
  RecipeCost,
  RecipeItem,
  RecipeItemInput,
  KardexEntry,
  KardexParams,
  LabSection,
  Lot,
  LotDetail,
  LotInput,
  LotUpdate,
  MeasurementUnit,
  MovementInput,
  MovementResult,
  PaginatedResponse,
  ProductDetail,
  ProductInput,
  ProductListItem,
  ProductListParams,
  ProductRecipeUsage,
  Product,
  Supplier,
  TopProcedure,
  TokenResponse,
  User,
  Warehouse,
  AuditEntry,
  AuditParams,
  AuditUser,
  GenerateResult,
  IncidentInput,
  OrderDetail,
  OrderInput,
  OrderListItem,
  OrderListParams,
  ReceiveInput,
  SupplierDetail,
  SupplierIncident,
  EvidenceFile,
  SupplierInput,
  SupplierListItem,
  SupplierProduct,
  SupplierProductInput,
  IncidentTypeGroup,
} from '@/types';

export const TOKEN_KEY = 'vitalab_token';
export const USER_KEY = 'vitalab_user';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Interceptor: agregar token a cada request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Interceptor: manejar errores de autenticación
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // Sesión vencida o token inválido: volver al login. Se excluye la propia
    // petición de login para que su error ("contraseña incorrecta") se muestre.
    const isLoginRequest = String(error.config?.url ?? '').includes('/auth/login');
    if (error.response?.status === 401 && !isLoginRequest) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;

// --- Servicios por módulo ---

export const authService = {
  login: (email: string, password: string) =>
    api.post<TokenResponse>('/auth/login', new URLSearchParams({ username: email, password }), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }),
  me: () => api.get<User>('/auth/me'),
  register: (data: { email: string; password: string; full_name: string; role?: string }) =>
    api.post('/auth/register', data),
  logout: () => api.post('/auth/logout'),
  changePassword: (current_password: string, new_password: string) =>
    api.post('/auth/change-password', { current_password, new_password }),
};

export const productService = {
  list: (params?: ProductListParams) => api.get<PaginatedResponse<ProductListItem>>('/products/', { params }),
  get: (id: number) => api.get<ProductDetail>(`/products/${id}`),
  recipes: (id: number) => api.get<ProductRecipeUsage[]>(`/products/${id}/recipes`),
  create: (data: ProductInput) => api.post<Product>('/products/', data),
  update: (id: number, data: ProductInput) => api.put<Product>(`/products/${id}`, data),
  remove: (id: number) => api.delete(`/products/${id}`),
  sections: () => api.get<LabSection[]>('/products/sections'),
};

export const catalogService = {
  units: () => api.get<MeasurementUnit[]>('/catalogs/units'),
  warehouses: () => api.get<Warehouse[]>('/catalogs/warehouses'),
  suppliers: () => api.get<Supplier[]>('/catalogs/suppliers'),
  incidentTypes: () => api.get<IncidentTypeGroup[]>('/catalogs/incident-types'),
};

export const lotService = {
  list: (params?: { product_id?: number; include_expired?: boolean }) => api.get<Lot[]>('/lots/', { params }),
  get: (id: number) => api.get<LotDetail>(`/lots/${id}`),
  create: (data: LotInput) => api.post<LotDetail>('/lots/', data),
  update: (id: number, data: LotUpdate) => api.patch<LotDetail>(`/lots/${id}`, data),
};

export const inventoryService = {
  movements: (params?: KardexParams) => api.get<PaginatedResponse<KardexEntry>>('/inventory/movements', { params }),
  createMovement: (data: MovementInput) => api.post<MovementResult>('/inventory/movements', data),
  kardex: (productId: number, params?: Omit<KardexParams, 'product_id' | 'movement_type'>) =>
    api.get<PaginatedResponse<KardexEntry>>(`/inventory/kardex/${productId}`, { params }),
  stock: (params?: { product_id?: number; warehouse_id?: number }) =>
    api.get<CurrentStock[]>('/inventory/stock', { params }),
  refreshStock: () => api.post('/inventory/refresh-stock'),
};

export const procedureService = {
  list: (params?: { search?: string; section_id?: number; page?: number; per_page?: number }) =>
    api.get<PaginatedResponse<ProcedureListItem>>('/procedures/', { params }),
  get: (id: number) => api.get<ProcedureDetail>(`/procedures/${id}`),
  cost: (id: number) => api.get<CostBreakdown>(`/procedures/${id}/cost`),
  create: (data: ProcedureInput) => api.post<Procedure>('/procedures/', data),
  update: (id: number, data: ProcedureInput) => api.put<Procedure>(`/procedures/${id}`, data),
  recipe: (id: number) => api.get<RecipeCost>(`/procedures/${id}/recipe`),
  addRecipeItem: (id: number, data: RecipeItemInput & { product_id: number }) =>
    api.post<RecipeItem>(`/procedures/${id}/recipe`, data),
  updateRecipeItem: (itemId: number, data: RecipeItemInput) => api.put<RecipeItem>(`/procedures/recipe-items/${itemId}`, data),
  removeRecipeItem: (itemId: number) => api.delete(`/procedures/recipe-items/${itemId}`),
};

export const contractService = {
  list: (params?: { search?: string; status?: ContractStatus; page?: number; per_page?: number }) =>
    api.get<PaginatedResponse<ContractListItem>>('/contracts/', { params }),
  get: (id: number) => api.get<ContractDetail>(`/contracts/${id}`),
  create: (data: ContractInput) => api.post<Contract>('/contracts/', data),
  update: (id: number, data: ContractInput) => api.put<Contract>(`/contracts/${id}`, data),
  addRate: (id: number, data: { procedure_id: number; agreed_rate: number; notes?: string | null }) =>
    api.post<ContractRate>(`/contracts/${id}/rates`, data),
  updateRate: (rateId: number, data: { agreed_rate: number; notes?: string | null }) =>
    api.put<ContractRate>(`/contracts/rates/${rateId}`, data),
  removeRate: (rateId: number) => api.delete(`/contracts/rates/${rateId}`),
  profitability: (id: number, params?: { fecha_inicio?: string; fecha_fin?: string }) =>
    api.get<ContractProfitability>(`/contracts/${id}/profitability`, { params }),
  exams: (id: number, params?: { fecha_inicio?: string; fecha_fin?: string; page?: number; per_page?: number }) =>
    api.get<PaginatedResponse<ExamLog>>(`/contracts/${id}/exams`, { params }),
  trend: (id: number, meses: number) => api.get<MonthPoint[]>(`/contracts/${id}/trend`, { params: { meses } }),
};

export const costingService = {
  procedureCost: (id: number) => api.get<CostBreakdown>(`/costing/procedure/${id}`),
  overhead: (params?: { page?: number; per_page?: number }) =>
    api.get<PaginatedResponse<OverheadCost>>('/costing/overhead', { params }),
  createOverhead: (data: OverheadInput) => api.post<OverheadCost>('/costing/overhead', data),
  updateOverhead: (id: number, data: OverheadInput) => api.put<OverheadCost>(`/costing/overhead/${id}`, data),
  removeOverhead: (id: number) => api.delete(`/costing/overhead/${id}`),
  settings: () => api.get<CostingSettings>('/costing/settings'),
  updateSettings: (data: CostingSettings) => api.put<CostingSettings>('/costing/settings', data),
  exams: (params?: { procedure_id?: number; page?: number; per_page?: number }) =>
    api.get<PaginatedResponse<ExamLog>>('/costing/exams', { params }),
  exam: (id: number) => api.get<ExamDetail>(`/costing/exams/${id}`),
  registerExam: (data: ExamInput) => api.post<ExamDetail>('/costing/exams', data),
  profitability: (params?: Record<string, unknown>) => api.get('/costing/profitability', { params }),
  profitabilitySummary: () => api.get('/costing/profitability/summary'),
};

export const alertService = {
  list: (params?: AlertListParams) => api.get<PaginatedResponse<Alert>>('/alerts/', { params }),
  summary: () => api.get<AlertSummary>('/alerts/summary'),
  generate: () => api.post<Record<string, AlertGenerationResult>>('/alerts/generate'),
  resolve: (id: number, notas: string) => api.patch<Alert>(`/alerts/${id}/resolve`, { notas }),
};

export const dashboardService = {
  overview: () => api.get<DashboardOverview>('/dashboard/overview'),
  kpis: () => api.get<ManagementKPIs>('/dashboard/kpis'),
  expiringLots: (limit = 20) => api.get<ExpiringLot[]>('/dashboard/expiring-lots', { params: { limit } }),
  topProcedures: (limit = 8) => api.get<TopProcedure[]>('/dashboard/top-procedures', { params: { limit } }),
  costDistribution: (procedureId: number) => api.get<CostDistribution>(`/dashboard/cost-distribution/${procedureId}`),
};


/** Registro de exámenes realizados: descuenta insumos por FEFO y guarda el costo real. */
export const procedureLogService = {
  preview: (data: { procedure_id: number; contract_id: number | null; quantity: number; performed_at: string | null }) =>
    api.post<ExamPreview>('/procedure-logs/preview', data),
  create: (data: ProcedureLogInput) => api.post<ExamBatchResult>('/procedure-logs/', data),
  batch: (data: ProcedureLogInput) => api.post<ExamBatchResult>('/procedure-logs/batch', data),
  list: (params?: ExamHistoryParams) => api.get<PaginatedResponse<ExamLog>>('/procedure-logs/', { params }),
  get: (id: number) => api.get<ExamDetail>(`/procedure-logs/${id}`),
};

type ReportParams = Record<string, string | number | string[] | undefined>;
/** months=2026-09&months=2026-10 (como lo espera FastAPI), no months[]=… */
const repeatParams = { indexes: null };

/** Reportes gerenciales en pantalla (los mismos datos que su Excel). */
export const managementReportService = {
  production: (params: ReportParams) => api.get<ProductionReport>('/reports/production', { params }),
  epsProfitability: (params: ReportParams) => api.get<EpsReport>('/reports/eps-profitability', { params }),
  monthlyComparison: (months: string[]) =>
    api.get<MonthlyComparison>('/reports/monthly-comparison', { params: { months }, paramsSerializer: repeatParams }),
  supplyConsumption: (params: ReportParams) => api.get<SupplyConsumptionReport>('/reports/supply-consumption', { params }),
};

export const supplierService = {
  list: (params: { search?: string; active?: boolean | ''; page?: number; per_page?: number }) =>
    api.get<PaginatedResponse<SupplierListItem>>('/suppliers/', { params }),
  get: (id: number) => api.get<SupplierDetail>(`/suppliers/${id}`),
  create: (data: SupplierInput) => api.post<SupplierDetail>('/suppliers/', data),
  update: (id: number, data: SupplierInput) => api.put<SupplierDetail>(`/suppliers/${id}`, data),
  deactivate: (id: number) => api.delete(`/suppliers/${id}`),
  addProduct: (id: number, data: SupplierProductInput) => api.post<SupplierProduct>(`/suppliers/${id}/products`, data),
  removeProduct: (id: number, productId: number) => api.delete(`/suppliers/${id}/products/${productId}`),
  reportIncident: (id: number, data: IncidentInput) => api.post<SupplierIncident>(`/suppliers/${id}/incidents`, data),
  updateIncident: (id: number, incidentId: number, data: { resolution?: string | null; resolved?: boolean }) =>
    api.put<SupplierIncident>(`/suppliers/${id}/incidents/${incidentId}`, data),
  uploadEvidence: (supplierId: number, incidentId: number, file: File, caption?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (caption) form.append('caption', caption);
    return api.post(`/suppliers/${supplierId}/incidents/${incidentId}/evidence`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  listEvidence: (supplierId: number, incidentId: number) =>
    api.get<EvidenceFile[]>(`/suppliers/${supplierId}/incidents/${incidentId}/evidence`),
  downloadEvidence: (supplierId: number, incidentId: number, ev: { id: number; file_name: string }) =>
    downloadFile(`/suppliers/${supplierId}/incidents/${incidentId}/evidence/${ev.id}/download`, {}, ev.file_name),
};

export const purchaseOrderService = {
  list: (params: OrderListParams) => api.get<PaginatedResponse<OrderListItem>>('/purchase-orders/', { params }),
  get: (id: number) => api.get<OrderDetail>(`/purchase-orders/${id}`),
  create: (data: OrderInput) => api.post<OrderDetail>('/purchase-orders/', data),
  update: (id: number, data: OrderInput) => api.put<OrderDetail>(`/purchase-orders/${id}`, data),
  generate: () => api.post<GenerateResult>('/purchase-orders/generate'),
  submit: (id: number) => api.post<OrderDetail>(`/purchase-orders/${id}/submit`),
  approve: (id: number) => api.post<OrderDetail>(`/purchase-orders/${id}/approve`),
  markSent: (id: number) => api.post<OrderDetail>(`/purchase-orders/${id}/mark-sent`),
  reject: (id: number, reason: string) => api.post<OrderDetail>(`/purchase-orders/${id}/reject`, { reason }),
  cancel: (id: number, reason: string) => api.post<OrderDetail>(`/purchase-orders/${id}/cancel`, { reason }),
  receive: (id: number, data: ReceiveInput) => api.post<OrderDetail>(`/purchase-orders/${id}/receive`, data),
  download: (id: number) => downloadFile(`/purchase-orders/${id}/download`, {}, `pedido_${id}.xlsx`),
  downloadPdf: (id: number) => downloadFile(`/purchase-orders/${id}/download-pdf`, {}, `pedido_${id}.pdf`),
};

export const auditService = {
  list: (params: AuditParams) => api.get<PaginatedResponse<AuditEntry>>('/audit/', { params }),
  scope: () => api.get<{ categories: string[] }>('/audit/scope'),
  users: () => api.get<AuditUser[]>('/audit/users'),
  export: (params: AuditParams) => downloadFile('/audit/export', { ...params }, 'auditoria.xlsx'),
};

export type ReportKey =
  | 'inventory'
  | 'movements'
  | 'profitability'
  | 'expiring'
  | 'costs'
  | 'purchase-suggestions'
  | 'exam-traceability'
  | 'audit-log'
  | 'exam-history'
  | 'production'
  | 'eps-profitability'
  | 'monthly-comparison'
  | 'supply-consumption';

/** Descarga un reporte Excel y lo guarda con el nombre que manda el servidor. */
export async function downloadReport(report: ReportKey, params: ReportParams = {}): Promise<string> {
  return downloadFile(`/reports/${report}`, { ...params, format: 'xlsx' }, `${report}.xlsx`);
}

/** Descarga cualquier archivo de la API (reportes, órdenes de compra, auditoría, facturas). */
export async function downloadFile(url: string, params: Record<string, unknown> = {}, fallbackName = 'archivo.xlsx'): Promise<string> {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  const response = await api.get<Blob>(url, {
    params: clean,
    paramsSerializer: repeatParams,
    responseType: 'blob',
  });
  const disposition = String(response.headers['content-disposition'] ?? '');
  // filename*=UTF-8''… (nombres con tildes) tiene prioridad sobre filename="…"
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const filename = utf8 ? decodeURIComponent(utf8) : (/filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName);
  const objectUrl = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Dar tiempo al navegador antes de liberar el archivo
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
  return filename;
}
