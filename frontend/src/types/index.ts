/**
 * Tipos TypeScript para RehabLab.
 */

// --- Auth ---
export type UserRole = 'admin' | 'coordinador' | 'auxiliar' | 'compras' | 'gerencia' | 'auditor' | 'bacteriologo' | 'estadistica' | 'visor_bodega';

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  user: User;
}

// --- Catálogos de apoyo ---
export interface LabSection {
  id: number;
  name: string;
  code: string | null;
  is_active: boolean;
}

export interface MeasurementUnit {
  id: number;
  name: string;
  abbreviation: string;
}

export interface Warehouse {
  id: number;
  name: string;
  location: string | null;
  temperature_controlled: boolean | null;
  temperature_min: number | null;
  temperature_max: number | null;
}

export interface Supplier {
  id: number;
  nit: string | null;
  business_name: string;
  trade_name: string | null;
  code: string;
  contact_name: string | null;
}

// --- Productos ---
export type InvimaStatus = 'vigente' | 'por_vencer' | 'vencido' | 'no_aplica';

/** Tipo del formato Kardex del laboratorio (migración 015); null = sin clasificar */
export type ProductType = 'reactivo' | 'reactivo_auxiliar' | 'control' | 'calibrador' | 'diluyente' | 'solucion_lavado' | 'insumo';

export const PRODUCT_TYPES: { value: ProductType; label: string }[] = [
  { value: 'reactivo', label: 'Reactivo' },
  { value: 'reactivo_auxiliar', label: 'Reactivo auxiliar' },
  { value: 'control', label: 'Control' },
  { value: 'calibrador', label: 'Calibrador' },
  { value: 'diluyente', label: 'Diluyente' },
  { value: 'solucion_lavado', label: 'Solución de lavado' },
  { value: 'insumo', label: 'Insumo' },
];

export interface Product {
  id: number;
  internal_code: string | null;
  skylab_code: string | null;
  name: string;
  generic_name: string | null;
  brand: string | null;
  presentation: string | null;
  section_id: number | null;
  section: LabSection | null;
  unit_id: number | null;
  unit: MeasurementUnit | null;
  stock_minimum: number;
  stock_maximum: number | null;
  /** Rendimiento: unidades de medida por presentación (catálogo maestro) */
  units_per_presentation: number | null;
  /** Controles y validaciones por mes (unidad del producto) */
  monthly_controls: number;
  invima_registry: string | null;
  invima_expiry_date: string | null;
  invima_status: InvimaStatus;
  is_reagent: boolean;
  requires_refrigeration: boolean;
  product_type?: ProductType | null;
  risk_class?: string | null;
  storage_temperature_min: number | null;
  storage_temperature_max: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductListItem extends Product {
  total_stock: number;
  /** Sin lotes vencidos ni que vencen en < 30 días: es el que se compara con el mínimo */
  useful_stock: number;
  /** Lotes vencidos con existencias (vencimiento del lote, no del INVIMA) */
  expired_lots: number;
  /** Lotes que vencen en menos de 30 días */
  expiring_lots_30d: number;
}

export interface ProductStock {
  total_stock: number;
  active_lots: number;
  nearest_expiry: string | null;
  weighted_avg_cost: number;
  /** Sin lotes vencidos ni que vencen en < 30 días */
  useful_stock: number;
  /** Lote con existencias más próximo a vencer, incluidos los ya vencidos sin descartar */
  nearest_lot_expiry: string | null;
  nearest_lot_number: string | null;
  /** Valor de los lotes que vencen en los próximos 90 días */
  value_at_risk: number;
  /** Valor de los lotes ya vencidos con existencias: pérdida */
  expired_value: number;
}

export interface ProductDetail extends Product {
  stock: ProductStock;
}

/** Cuerpo de POST/PUT /products */
export interface ProductInput {
  name: string;
  internal_code: string | null;
  skylab_code: string | null;
  generic_name: string | null;
  brand: string | null;
  presentation: string | null;
  section_id: number;
  unit_id: number;
  stock_minimum: number;
  stock_maximum: number | null;
  units_per_presentation: number;
  monthly_controls: number;
  invima_registry: string | null;
  invima_expiry_date: string | null;
  is_reagent: boolean;
  requires_refrigeration: boolean;
  product_type?: ProductType | null;
  risk_class?: string | null;
  storage_temperature_min: number | null;
  storage_temperature_max: number | null;
}

export interface ProductRecipeUsage {
  recipe_id: number;
  procedure_id: number;
  cups_code: string;
  procedure_name: string;
  quantity_per_test: number;
  unit_abbreviation: string | null;
  is_required: boolean;
}

export interface ProductListParams {
  search?: string;
  section_id?: number;
  page?: number;
  per_page?: number;
}

// --- Lotes ---
export type LotStatus = 'disponible' | 'agotado' | 'vencido' | 'cuarentena' | 'retirado';

export interface Lot {
  id: number;
  product_id: number;
  lot_number: string;
  supplier_id: number | null;
  supplier: Supplier | null;
  warehouse_id: number | null;
  warehouse: Warehouse | null;
  initial_quantity: number;
  current_quantity: number;
  unit_cost: number;
  purchase_price: number | null;
  invoice_number: string | null;
  manufacture_date: string | null;
  expiry_date: string;
  received_date: string;
  status: LotStatus;
  certificate_of_analysis: boolean | null;
  arrival_temperature?: number | null;
  notes: string | null;
  created_at: string;
  product?: { id: number; name: string; internal_code: string | null } | null;
}

export interface LotDetail extends Lot {
  product: { id: number; name: string; internal_code: string | null };
}

/** Cuerpo de POST /lots */
export interface LotInput {
  product_id: number;
  lot_number: string;
  supplier_id: number | null;
  warehouse_id: number;
  initial_quantity: number;
  unit_cost: number;
  purchase_price: number | null;
  invoice_number: string | null;
  manufacture_date: string | null;
  expiry_date: string;
  certificate_of_analysis: boolean;
  notes: string | null;
}

export interface LotUpdate {
  supplier_id?: number | null;
  unit_cost?: number | null;
  purchase_price?: number | null;
  invoice_number?: string | null;
  notes?: string | null;
}

// --- Inventario ---
export type MovementType = 'entrada' | 'salida' | 'ajuste_entrada' | 'ajuste_salida' | 'devolucion' | 'traslado_salida' | 'traslado_entrada';

export interface InventoryMovement {
  id: number;
  lot_id: number;
  movement_type: MovementType;
  quantity: number;
  unit_cost_at_movement: number | null;
  reason: string | null;
  reference_document: string | null;
  created_at: string;
}

/** Fila de vw_kardex (GET /inventory/movements y /inventory/kardex/:id) */
export interface KardexEntry {
  movement_id: number;
  product_id: number;
  product_name: string;
  internal_code: string | null;
  lot_number: string;
  movement_type: MovementType;
  quantity: number;
  unit_cost_at_movement: number | null;
  total_value: number | null;
  reference_document: string | null;
  reason: string | null;
  performed_by: string | null;
  movement_date: string;
  warehouse_name: string | null;
  supplier_name: string | null;
  section_name: string | null;
  lot_expiry_date: string | null;
}

export interface KardexParams {
  product_id?: number;
  movement_type?: MovementType;
  fecha_inicio?: string;
  fecha_fin?: string;
  page?: number;
  per_page?: number;
}

/** Cuerpo de POST /inventory/movements */
export interface MovementInput {
  movement_type: 'entrada' | 'salida' | 'ajuste_entrada' | 'ajuste_salida';
  quantity: number;
  product_id?: number;
  lot_id?: number;
  warehouse_id?: number | null;
  reason?: string | null;
  reference_document?: string | null;
}

export interface MovementResult {
  movement_type: MovementType;
  total_quantity: number;
  lots: { lot_id: number; lot_number: string; quantity: number; unit_cost: number; expiry_date: string }[];
}

export interface CurrentStock {
  product_id: number;
  internal_code: string | null;
  product_name: string;
  section_id: number | null;
  section_name: string | null;
  stock_minimum: number | null;
  stock_maximum: number | null;
  total_stock: number;
  active_lots: number;
  nearest_expiry: string | null;
  weighted_avg_cost: number;
}

// --- Procedimientos ---
export interface Procedure {
  id: number;
  cups_code: string;
  name: string;
  description: string | null;
  section_id: number | null;
  section: LabSection | null;
  estimated_minutes: number | null;
  requires_specialist: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProcedureListItem extends Procedure {
  recipe_items: number;
  estimated_cost: number;
}

export interface ProcedureInput {
  cups_code: string;
  name: string;
  description: string | null;
  section_id: number;
  estimated_minutes: number | null;
  requires_specialist: boolean;
  is_active: boolean;
}

export type PriceSource = 'promedio' | 'ultimo_lote' | 'sin_precio';

export interface RecipeItem {
  id: number;
  procedure_id: number;
  product_id: number;
  product_name: string;
  internal_code: string | null;
  unit_abbreviation: string | null;
  quantity_per_test: number;
  is_required: boolean;
  notes: string | null;
  unit_cost: number;
  price_source: PriceSource;
  subtotal: number;
  available_stock: number;
}

export interface RecipeCost {
  items: RecipeItem[];
  direct_cost: number;
}

export interface ProcedureDetail extends Procedure {
  recipe: RecipeCost;
}

export interface RecipeItemInput {
  quantity_per_test: number;
  is_required: boolean;
  notes: string | null;
}

// --- Contratos ---
export type ContractStatus = 'activo' | 'suspendido' | 'vencido' | 'terminado';

export interface Contract {
  id: number;
  entity_name: string;
  entity_nit: string | null;
  contract_number: string | null;
  start_date: string;
  end_date: string | null;
  status: ContractStatus;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  notes: string | null;
  created_at: string;
}

export interface ContractListItem extends Contract {
  rates_count: number;
  exams_count: number;
  /** Margen real (Σ margen ÷ Σ tarifa de exámenes registrados); null sin exámenes */
  margin_percentage: number | null;
}

export interface ContractRate {
  id: number;
  contract_id: number;
  procedure_id: number;
  cups_code: string;
  procedure_name: string;
  agreed_rate: number;
  effective_from: string;
  effective_to: string | null;
  notes: string | null;
  current_cost: number;
  margin: number;
  margin_percentage: number;
}

export interface ContractDetail extends Contract {
  rates: ContractRate[];
}

export interface ContractInput {
  entity_name: string;
  entity_nit: string | null;
  contract_number: string | null;
  start_date: string;
  end_date: string | null;
  status: ContractStatus;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  notes: string | null;
}

// --- Rentabilidad (datos reales de procedure_logs) ---
export interface ProfitRow {
  exams: number;
  revenue: number;
  cost: number;
  margin: number;
  margin_percentage: number | null;
}

export interface ContractProfit extends ProfitRow {
  contract_id: number;
  entity_name: string;
}

export interface ContractProfitability {
  contract_id: number;
  entity_name: string;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  procedures: (ProfitRow & { procedure_id: number; cups_code: string; procedure_name: string })[];
  totals: ProfitRow;
  exams_without_rate: number;
}

export interface MonthPoint extends ProfitRow {
  /** YYYY-MM */
  month: string;
}

export interface LossProcedure {
  procedure_id: number;
  cups_code: string;
  procedure_name: string;
  contract_id: number;
  entity_name: string;
  exams: number;
  avg_cost: number;
  avg_rate: number;
  margin: number;
  margin_percentage: number;
}

export interface ExpiringLot {
  product_id: number;
  product_name: string;
  lot_id: number;
  lot_number: string;
  expiry_date: string;
  /** Negativo = vencido sin descartar */
  days_until_expiry: number;
  current_quantity: number;
  unit: string | null;
  unit_cost: number | null;
  value_at_risk: number;
  warehouse_name: string | null;
}

// --- Costeo ---
export type OverheadCategory =
  | 'mano_de_obra'
  | 'servicios_publicos'
  | 'depreciacion_equipos'
  | 'mantenimiento'
  | 'administrativos';

export interface OverheadCost {
  id: number;
  name: string;
  category: OverheadCategory;
  cost_type: string;
  monthly_amount: number;
  description: string | null;
  position: string | null;
  monthly_hours: number | null;
  hourly_rate: number | null;
  allocation_method: string;
  is_active: boolean;
  effective_from: string;
  effective_to: string | null;
}

export interface OverheadInput {
  name: string;
  category: OverheadCategory;
  monthly_amount: number;
  description: string | null;
  position: string | null;
  monthly_hours: number | null;
  effective_from: string | null;
  effective_to: string | null;
}

export interface CostingSettings {
  monthly_exam_volume: number | null;
}

export interface ContractRateComparison {
  contract_id: number;
  entity_name: string;
  agreed_rate: number;
  margin: number;
  margin_percentage: number;
}

export interface CostBreakdown {
  procedure_id: number;
  direct_cost: number;
  labor_cost: number;
  overhead_cost: number;
  total_cost: number;
  labor_rate_per_minute: number | null;
  overhead_per_exam: number | null;
  monthly_exam_volume: number | null;
  rates: ContractRateComparison[];
  warnings: string[];
}

export interface ExamLog {
  id: number;
  procedure_id: number;
  cups_code: string;
  procedure_name: string;
  contract_id: number | null;
  entity_name: string | null;
  patient_identifier: string | null;
  performed_at: string;
  performed_by: string | null;
  direct_material_cost: number;
  labor_cost: number;
  overhead_cost: number;
  total_cost: number;
  agreed_rate: number | null;
  margin: number | null;
  margin_percentage: number | null;
  notes: string | null;
}

export interface ExamDetail extends ExamLog {
  consumption: {
    product_id: number;
    product_name: string;
    lot_id: number;
    lot_number: string;
    quantity_consumed: number;
    unit_cost: number;
    total_cost: number;
  }[];
}

export interface ExamInput {
  procedure_id: number;
  contract_id: number | null;
  patient_identifier: string | null;
  notes: string | null;
}

export interface ProfitabilityItem {
  contract_id: number;
  entity_name: string;
  procedure_id: number;
  cups_code: string;
  procedure_name: string;
  agreed_rate: number;
  avg_total_cost: number;
  total_performed: number;
  avg_margin: number;
  margin_percentage: number;
  total_margin: number;
}

// --- Alertas ---
export type AlertType =
  | 'vencimiento_lote'
  | 'stock_minimo'
  | 'stock_maximo'
  | 'vencimiento_invima'
  | 'sin_movimiento'
  | 'vencimiento_contrato';
/** info = baja, warning = media, high = alta, critical = crítica */
export type AlertSeverity = 'info' | 'warning' | 'high' | 'critical';
export type AlertStatus = 'activa' | 'leida' | 'resuelta' | 'ignorada';

export interface Alert {
  id: number;
  alert_type: AlertType;
  severity: AlertSeverity;
  status: AlertStatus;
  product_id: number | null;
  lot_id: number | null;
  contract_id: number | null;
  product_name: string | null;
  contract_name: string | null;
  title: string;
  message: string;
  action_taken: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface AlertListParams {
  status?: AlertStatus;
  alert_type?: AlertType;
  severity?: AlertSeverity;
  page?: number;
  per_page?: number;
}

export interface AlertSummary {
  total: number;
  critical: number;
  by_type: Partial<Record<AlertType, number>>;
  by_severity: Partial<Record<AlertSeverity, number>>;
}

export interface AlertGenerationResult {
  creadas: number;
  actualizadas: number;
  cerradas: number;
}

// --- Dashboard ---
export interface Comparison {
  current: number;
  /** Mismo periodo del mes anterior; null si no hubo exámenes */
  previous: number | null;
}

export interface ManagementKPIs {
  inventory_value: number;
  low_stock_products: number;
  expiring_lots_30d: number;
  value_at_risk_30d: number;
  active_alerts: number;
  critical_alerts: number;
  /** null para roles sin acceso a información financiera */
  month_margin: Comparison | null;
  month_revenue: Comparison | null;
  month_exams: Comparison;
  exams_today: number;
  exams_week: number;
}

export interface TopProcedure {
  procedure_id: number;
  cups_code: string;
  procedure_name: string;
  exams: number;
  cost: number;
  /** null para roles sin acceso financiero */
  margin: number | null;
  margin_percentage: number | null;
}

export interface CostDistribution {
  procedure_id: number;
  /** 'real' = promedio de exámenes registrados; 'estimado' = costeo actual */
  source: 'real' | 'estimado';
  exams: number;
  direct: number;
  labor: number;
  overhead: number;
  direct_pct: number;
  labor_pct: number;
  overhead_pct: number;
}

export interface PendingActions {
  purchase_orders: number;
  transfers: number;
  requests: number;
  missing_recipes: number;
}

export interface DashboardOverview {
  kpis: ManagementKPIs;
  profit_by_contract: ContractProfit[];
  exam_trend: MonthPoint[];
  loss_procedures: LossProcedure[];
  /** Vencidos con existencias + vencen en ≤ 90 días, el más urgente primero */
  expiring_lots: ExpiringLot[];
  /** Valor de los lotes que vencen en ≤ 90 días (aún no vencidos) */
  expiring_value_90d: number;
  /** Valor de los lotes ya vencidos sin descartar */
  expired_value: number;
  pending: PendingActions;
}

// --- Paginación ---
export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  per_page: number;
  pages: number;
}

// --- Registro de exámenes (/procedure-logs) ---

export interface ProcedureLogInput {
  procedure_id: number;
  contract_id: number;
  patient_id: string | null;
  quantity: number;
  /** ISO con zona horaria; sin enviar = ahora */
  performed_at: string | null;
  notes: string | null;
}

export interface ExamPreviewItem {
  product_id: number;
  product_name: string;
  unit_abbreviation: string | null;
  quantity_per_test: number;
  quantity_needed: number;
  available_stock: number;
  unit_cost: number | null;
  sufficient: boolean;
}

export interface ExamPreview {
  procedure_id: number;
  cups_code: string;
  procedure_name: string;
  contract_id: number | null;
  entity_name: string | null;
  quantity: number;
  items: ExamPreviewItem[];
  estimated_cost_per_exam: number;
  estimated_total_cost: number;
  /** null para roles sin acceso a información financiera */
  agreed_rate: number | null;
  total_rate: number | null;
  estimated_margin: number | null;
  estimated_margin_percentage: number | null;
  can_register: boolean;
  warnings: string[];
}

export interface ExamLotUsage {
  product_id: number;
  product_name: string;
  lot_id: number;
  lot_number: string;
  quantity_consumed: number;
  unit_cost: number;
  total_cost: number;
  exams: number;
}

export interface ExamBatchResult {
  count: number;
  exams: ExamLog[];
  direct_material_cost: number;
  total_cost: number;
  total_rate: number | null;
  total_margin: number | null;
  margin_percentage: number | null;
  consumption: ExamLotUsage[];
  stock_alerts: string[];
}

export interface ExamHistoryParams {
  fecha_inicio?: string;
  fecha_fin?: string;
  procedure_id?: number;
  contract_id?: number;
  page?: number;
  per_page?: number;
}

// --- Reportes gerenciales ---

export interface ProductionTotals {
  exams: number;
  total_cost: number;
  total_revenue: number;
  total_margin: number;
  margin_percentage: number | null;
}

export interface ProductionRow extends ProductionTotals {
  procedure_id: number;
  cups_code: string;
  procedure_name: string;
  exams_without_rate: number;
}

export interface ProductionReport {
  fecha_inicio: string;
  fecha_fin: string;
  rows: ProductionRow[];
  totals: ProductionTotals;
}

export type Semaforo = 'verde' | 'amarillo' | 'rojo';

export interface EpsRow extends ProductionTotals {
  contract_id: number;
  entity_name: string;
  contract_number: string | null;
  revenue_share: number;
  semaforo: Semaforo;
}

export interface EpsReport {
  fecha_inicio: string;
  fecha_fin: string;
  rows: EpsRow[];
  totals: ProductionTotals;
}

export interface MonthRow extends ProductionTotals {
  month: string;
  change_points: number | null;
  margin_drop_alert: boolean;
}

export interface MonthlyComparison {
  rows: MonthRow[];
  alerts: string[];
}

export interface SupplyRow {
  product_id: number;
  product_name: string;
  unit: string | null;
  total_consumed: number;
  total_cost: number;
  current_stock: number;
  useful_stock: number;
  daily_average: number;
  coverage_days: number | null;
  low_coverage: boolean;
}

export interface SupplyConsumptionReport {
  fecha_inicio: string;
  fecha_fin: string;
  days: number;
  coverage_threshold_days: number;
  rows: SupplyRow[];
  total_cost: number;
}

export * from './purchasing';
export * from './lab';
export * from './enterprise';
export * from './mapa';
export * from './bodega';
