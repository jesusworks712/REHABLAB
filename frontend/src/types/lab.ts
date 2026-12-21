/** Tipos de los módulos del flujo real del laboratorio (migración 006). */

import type { ProductType, UserRole } from './index';
import type { GenerateResult } from './purchasing';

// ---------------------------------------------------------------- Kardex
export type KardexType = 'ingreso' | 'salida' | 'devolucion';

export interface KardexDay {
  day: number;
  ingreso: number;
  salida: number;
  devolucion: number;
}

export interface KardexGridRow {
  product_id: number;
  product_name: string;
  internal_code: string | null;
  unit: string | null;
  section: string | null;
  opening_balance: number;
  days: KardexDay[];
  total_ingreso: number;
  total_salida: number;
  total_devolucion: number;
  closing_balance: number;
  // Formato del laboratorio (migración 015)
  brand?: string | null;
  presentation?: string | null;
  invima_registry?: string | null;
  risk_class?: string | null;
  product_type?: ProductType | null;
  product_type_label?: string;
  units_per_presentation?: number | null;
  /** Lotes en poder del bacteriólogo (estimados FEFO), del que vence primero al último */
  lots?: { lot_id: number; lot_number: string; expiry_date: string; days_to_expiry: number; quantity: number }[];
}

export interface KardexRecord {
  id: number;
  entry_date: string;
  entry_type: KardexType;
  quantity: number;
  product_id: number;
  product_name: string;
  lot_number: string | null;
  notes: string | null;
  voided: boolean;
  void_reason: string | null;
  created_at: string;
}

export interface SectionRef {
  id: number;
  name: string;
  is_primary?: boolean;
}

export interface KardexGrid {
  user: { id: string; full_name: string; role: UserRole };
  sections: SectionRef[];
  year: number;
  month: number;
  label: string;
  days_in_month: number;
  rows: KardexGridRow[];
  entries: KardexRecord[];
}

export interface KardexProduct {
  id: number;
  name: string;
  internal_code: string | null;
  section_id: number | null;
  section: string | null;
  unit: string | null;
  /** Unidades por caja o kit (rendimiento) */
  units_per_presentation?: number | null;
  presentation?: string | null;
}

export interface KardexLot {
  id: number;
  lot_number: string;
  expiry_date: string;
  current_quantity: number;
}

export interface KardexEntryInput {
  product_id: number;
  lot_id?: number | null;
  entry_date: string;
  entry_type: KardexType;
  quantity: number;
  notes?: string | null;
  user_id?: string | null;
}

export interface Bacteriologist {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  sections: SectionRef[];
}

export interface KardexReconRow {
  product_id: number;
  product_name: string;
  unit: string | null;
  section: string | null;
  kardex_ingreso: number;
  kardex_devolucion: number;
  kardex_salida: number;
  system_salidas: number;
  difference: number;
  status: 'coincide' | 'diferencia' | 'sin_kardex';
  by_user: { user_id: string; full_name: string; ingreso: number; salida: number; devolucion: number }[];
}

export interface KardexRecon {
  label: string;
  rows: KardexReconRow[];
  summary: { products: number; with_difference: number; without_kardex: number };
  note: string;
}

// ---------------------------------------------------------------- Períodos
export type PeriodStatus = 'abierto' | 'cerrado' | 'reabierto';

export interface Period {
  id: number | null;
  year: number;
  month: number;
  label: string;
  status: PeriodStatus;
  closed_by: string | null;
  closed_at: string | null;
  reopened_by: string | null;
  reopened_at: string | null;
  reopen_reason: string | null;
  production_records: number;
  reconciliation_rows: number;
  unjustified_differences: number;
  is_current: boolean;
}

export interface CurrentPeriod {
  year: number;
  month: number;
  label: string;
  status: 'abierto' | 'cerrado';
}

// ---------------------------------------------------------------- Producción
export interface ProductionPreview {
  mapping: { field: string; column: string }[];
  missing_columns: string[];
  rows_read: number;
  excluded: { reason: string; count: number }[];
  unmatched_cups: { cups_code: string; quantity: number }[];
  unmatched_clients: { name: string; quantity: number }[];
  period: string;
  period_label: string;
  period_closed: boolean;
  existing_records: number;
  to_import: number;
  total_tests: number;
  matched_tests: number;
  procedures_found: number;
  billed_value: number;
  sample: {
    cups_code: string;
    test_name: string | null;
    procedure_name: string | null;
    contract_name: string | null;
    contract: string | null;
    site: string | null;
    quantity: number;
    unit_price: number | null;
    performed_date: string | null;
    sample_status: string | null;
  }[];
}

export interface ProductionImportResult {
  import_id: number;
  records: number;
  tests: number;
  unmatched_records: number;
  excluded: { reason: string; count: number }[];
}

export interface ProductionImportRow {
  id: number;
  period: string;
  period_label: string;
  file_name: string | null;
  total_records: number;
  unmatched_records: number;
  imported_by: string | null;
  import_date: string;
}

export type ProductionSource = 'importada' | 'registrada' | null;

export interface ProductionSummary {
  period: string;
  label: string;
  source: ProductionSource;
  total_tests: number;
  billed_value: number;
  unvalidated_tests: number;
  by_section: { section: string; tests: number; value: number }[];
  by_contract: { contract: string; tests: number; value: number }[];
  by_procedure: { cups_code: string; name: string; validated: boolean; tests: number; value: number }[];
  note: string;
}

export interface ProductionTrendPoint {
  period: string;
  label: string;
  tests: number;
  source: ProductionSource;
}

export interface StatisticRow {
  product_id: number;
  product_name: string;
  internal_code: string | null;
  presentation: string | null;
  unit: string | null;
  cups_codes: string[];
  section: string | null;
  months: { period: string; value: number }[];
  /** Nombres históricos de las columnas: hoy son la suma de los meses base, su promedio y el margen */
  sum_last_5_months: number | null;
  avg_last_3_months: number | null;
  additional_20_percent: number | null;
  controls_validations: number | null;
  total_suggested: number | null;
  yield_per_presentation: number | null;
  suggested_order_quantity: number | null;
  useful_stock: number | null;
  pending_in_orders: number | null;
  to_order: number | null;
  status: 'calculado' | 'pendiente_validar';
  order_notes: string | null;
}

export interface Statistics {
  period: string;
  label: string;
  months: { period: string; label: string; source: ProductionSource }[];
  calculated_at: string | null;
  calculated_by: string | null;
  /** Meses base, margen de seguridad (%) y días de cobertura usados (Configuración → Parámetros) */
  parameters: { base_months: number; safety_percent: number; coverage_days: number };
  rows: StatisticRow[];
}

export interface SuggestedOrderInput {
  period: string;
  lines: { product_id: number; presentations: number; notes?: string | null }[];
}

export type { GenerateResult };

// ---------------------------------------------------------------- Conciliación
export type JustificationCategory = 'desperdicio' | 'calibracion' | 'control_calidad' | 'repeticion' | 'error_registro' | 'otro';

export interface ReconRow {
  id: number;
  product_id: number;
  product_name: string;
  internal_code: string | null;
  unit: string | null;
  section: string | null;
  expected: number;
  actual: number;
  difference: number;
  difference_pct: number | null;
  unit_cost: number | null;
  difference_value: number | null;
  within_tolerance: boolean;
  status: 'ok' | 'pendiente' | 'justificada';
  justification_category: JustificationCategory | null;
  justification_label: string | null;
  justification: string | null;
  justified_by: string | null;
  justified_at: string | null;
  production_source: string | null;
}

export interface Reconciliation {
  period: string;
  label: string;
  period_status: PeriodStatus;
  generated: boolean;
  tolerance_pct: number;
  categories: { value: JustificationCategory; label: string }[];
  rows: ReconRow[];
  summary: { products: number; with_difference: number; pending: number; justified: number; excess_value: number; deficit_value: number };
}

// ---------------------------------------------------------------- Traslados
export type TransferStatus = 'pendiente' | 'confirmado' | 'rechazado';

export interface Transfer {
  id: number;
  status: TransferStatus;
  lot_id: number;
  lot_number: string;
  product_id: number;
  product_name: string;
  unit: string | null;
  expiry_date: string;
  quantity: number;
  lot_current_quantity: number;
  from_warehouse: string | null;
  to_warehouse: string | null;
  from_section: string | null;
  to_section: string | null;
  requested_by: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  rejection_reason: string | null;
  notes: string | null;
  created_at: string;
}

export interface TransferInput {
  lot_id: number;
  to_warehouse_id: number;
  to_section_id?: number | null;
  quantity: number;
  notes?: string | null;
}

// ---------------------------------------------------------------- Equipos
export interface Equipment {
  id: number;
  section_id: number;
  section: string | null;
  name: string;
  brand: string | null;
  model: string | null;
  serial_number: string | null;
  notes: string | null;
  is_active: boolean;
  procedures: { id: number; cups_code: string; name: string; is_primary: boolean }[];
}

export interface EquipmentInput {
  section_id: number;
  name: string;
  brand?: string | null;
  model?: string | null;
  serial_number?: string | null;
  notes?: string | null;
  is_active: boolean;
  procedure_ids: number[];
}

// ---------------------------------------------------------------- Carga masiva
export type BulkType = 'products' | 'procedures' | 'recipes' | 'lots';

export interface BulkRow {
  row: number;
  status: 'nuevo' | 'existe' | 'error';
  label: string;
  message: string | null;
}

export interface BulkResult {
  type: BulkType;
  columns: string[];
  rows: BulkRow[];
  summary: { total: number; new: number; existing: number; errors: number };
  created?: number;
}

// ---------------------------------------------------------------- Usuarios y configuración
export interface AdminUser {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  role_label: string;
  is_active: boolean;
  last_login: string | null;
  created_at: string;
  sections: SectionRef[];
}

export interface AdminUserInput {
  email?: string;
  full_name: string;
  role: UserRole;
  password?: string;
  is_active: boolean;
  section_ids: number[];
}

export interface SectionConfig {
  id: number;
  name: string;
  code: string | null;
  description: string | null;
  is_active: boolean;
  responsible_user_id: string | null;
  responsible: string | null;
  products: number;
  /** false = la sección se remite a otro laboratorio (no cuenta en pedidos ni conciliación) */
  processed_in_lab: boolean;
  enterprise_name: string | null;
  /** Migración 025: control de temperatura/humedad */
  tracks_environment: boolean;
  env_temp_min: number | null;
  env_temp_max: number | null;
  env_humidity_min: number | null;
  env_humidity_max: number | null;
  /** Migración 030: modo de inventario */
  inventory_mode: 'examenes' | 'solicitudes';
}

export interface Parameter {
  key: string;
  label: string;
  type: 'text' | 'int' | 'user';
  value: string;
  /** Para type 'user': usuarios activos */
  options?: { value: string; label: string }[] | null;
}

// ---------------------------------------------------------------- Reportes
export interface FpiReport {
  period: string;
  label: string;
  period_status: string;
  totals: {
    opening_value: number;
    purchases_value: number;
    consumption_value: number;
    losses_value: number;
    closing_value: number;
    purchases_subtotal: number;
    purchases_tax: number;
    purchases_total: number;
    tax_pending_lines: number;
  };
  by_supplier: { supplier: string; nit: string | null; invoices: number; subtotal: number; tax: number; total: number; tax_pending: number }[];
  purchases: {
    date: string;
    supplier: string;
    invoice: string;
    order_number: string | null;
    product: string;
    lot_number: string;
    quantity: number;
    subtotal: number;
    tax: number | null;
    total: number;
  }[];
  inventory: {
    product_id: number;
    product: string;
    section: string;
    unit: string | null;
    opening_value: number;
    purchases_value: number;
    consumption_value: number;
    losses_value: number;
    closing_qty: number;
    closing_value: number;
  }[];
  notes: string[];
}

export interface CostPerTestRow {
  procedure_id: number;
  cups_code: string;
  name: string;
  section: string;
  direct_cost: number;
  labor_cost: number;
  overhead_cost: number;
  total_cost: number;
  supplies: number;
  avg_rate: number | null;
  margin: number | null;
  margin_pct: number | null;
  status: 'rentable' | 'perdida' | 'sin_receta' | 'sin_tarifa';
}

export interface CostPerTest {
  rows: CostPerTestRow[];
  summary: { procedures: number; profitable: number; losing: number; without_recipe: number; without_rate: number };
  note: string;
}

export interface SectionConsumption {
  period: string;
  label: string;
  by_section: { section: string; value: number; losses_value: number; products: number; share_pct: number }[];
  products: { section: string; product_id: number; product: string; unit: string | null; quantity: number; value: number; losses_value: number }[];
  total_value: number;
}

export interface StockValuation {
  rows: { supplier_id: number | null; supplier: string; products: number; lots: number; value: number; value_at_risk: number; share_pct: number }[];
  total_value: number;
  cutoff: string;
}

export interface CrossFlowRow {
  section_id: number | null;
  section: string;
  product_id: number;
  product: string;
  consumo_examenes: number;
  entregado_bodega: number;
  diferencia: number;
}

export interface CrossFlowReport {
  year: number;
  month: number;
  section_id: number | null;
  rows: CrossFlowRow[];
  total_consumo_examenes: number;
  total_entregado_bodega: number;
  total_diferencia: number;
}

// --- Conteo físico mensual (migración 012) ---
export type PhysicalCountStatus = 'en_proceso' | 'finalizado';

export interface PhysicalCountSummary {
  items: number;
  counted: number;
  pending: number;
  with_difference: number;
  adjusted: number;
  value_system: number;
  value_missing: number;
  value_surplus: number;
  value_difference: number;
}

export interface PhysicalCountListItem {
  id: number;
  name: string;
  warehouse_id: number;
  warehouse: string | null;
  performed_date: string;
  status: PhysicalCountStatus;
  performed_by: string | null;
  closed_at: string | null;
  summary: PhysicalCountSummary;
}

export interface PhysicalCountItem {
  id: number;
  product_id: number;
  product_code: string | null;
  product_name: string;
  unit: string | null;
  product_type: string | null;
  product_generic_name: string | null;
  lot_id: number | null;
  lot_number: string | null;
  expiry_date: string | null;
  lot_status: string | null;
  system_quantity: number;
  counted_quantity: number | null;
  difference: number | null;
  unit_cost: number;
  value_difference: number | null;
  notes: string | null;
  adjustment_applied: boolean;
  adjusted_at: string | null;
  adjusted_by: string | null;
}

export interface PhysicalCount extends Omit<PhysicalCountListItem, 'closed_at'> {
  notes: string | null;
  closed_at: string | null;
  closed_by: string | null;
  items: PhysicalCountItem[];
}

export interface PhysicalCountItemInput {
  id: number;
  counted_quantity: number | null;
  notes: string | null;
}
