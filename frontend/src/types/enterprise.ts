/** Informes de estadística de Enterprise (migraciones 009 y 010). */

export type EnterpriseFormat = 'POR_AREA' | 'POR_LABORATORIO' | 'PLANO';
export type MonthSource = 'importada' | 'registrada' | null;

export interface EnterpriseSheet {
  sheet: string;
  format: EnterpriseFormat;
  format_label: string;
  start_date: string;
  end_date: string;
  full_month: boolean;
  enterprise_user: string | null;
  areas: number;
  exams: number;
  tests: number;
  /** null = no informado (hoja plana) */
  orders: number | null;
  patient_price: number | null;
  verified_totals: number;
  mismatches: string[];
}

export interface EnterprisePreviewMonth {
  period: string;
  period_label: string;
  sheets: EnterpriseSheet[];
  areas: number;
  exams: number;
  tests: number;
  orders: number | null;
  patient_price: number | null;
  new_areas: string[];
  new_cups: { cups: string; name: string }[];
  warnings: string[];
  /** Áreas cuya suma no cuadra con su «Total pruebas grupo»: importar exige confirmación */
  mismatches: string[];
  verified_totals: number;
  period_closed: boolean;
  existing_records: number;
  top_exams: { cups: string; name: string; area: string | null; tests: number }[];
}

export interface EnterprisePreview {
  file_name: string;
  months: EnterprisePreviewMonth[];
  other_sheets: string[];
  /** Hojas planas ignoradas porque el libro ya trae el informe original (con el resultado del cotejo) */
  ignored_sheets: { sheet: string; reason: string }[];
}

export interface EnterpriseImportResult {
  months: { import_id: number; period: string; period_label: string; exams: number; tests: number; orders: number | null; replaced: boolean; warnings: string[] }[];
  sheets_processed: number;
  other_sheets: string[];
  ignored_sheets: { sheet: string; reason: string }[];
  new_procedures: string[];
  new_sections: string[];
  tests: number;
}

export interface EnterpriseImport {
  id: number;
  period: string;
  period_label: string;
  file_name: string | null;
  format: EnterpriseFormat | null;
  format_label: string;
  start_date: string | null;
  end_date: string | null;
  enterprise_user: string | null;
  exams: number;
  tests: number;
  orders: number | null;
  patient_price: number | null;
  sheets: EnterpriseSheet[];
  imported_by: string | null;
  import_date: string;
  notes: string | null;
  status: 'procesado' | 'anulado';
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
}

export interface EnterpriseImportDetail extends EnterpriseImport {
  records: {
    id: number;
    procedure_id: number | null;
    cups: string;
    name: string | null;
    section: string | null;
    tests: number;
    orders: number;
    patient_price: number;
    needs_review: boolean;
  }[];
}

export interface CupsItem {
  id: number;
  cups: string;
  name: string;
  section_id: number | null;
  section: string | null;
  needs_review: boolean;
  monthly_controls: number;
  has_recipe: boolean;
}

export interface CupsUpdateInput {
  monthly_controls?: number;
  section_id?: number;
  reviewed?: boolean;
  name?: string;
  main_product_id?: number | null;
}

export interface PortafolioMonth {
  period: string;
  label: string;
  source: MonthSource;
}

/** Parámetros del cálculo del pedido (Configuración → Parámetros; Dra. Pilar, dic. 2026) */
export interface OrderParameters {
  base_months: number;
  safety_percent: number;
  coverage_days: number;
}

export interface PortafolioRow {
  procedure_id: number;
  cups: string;
  name: string;
  section_id: number | null;
  section: string | null;
  needs_review: boolean;
  /** false = se remite a otro laboratorio: sin consumo */
  processed_in_lab: boolean;
  months: { period: string; value: number | null }[];
  sum_5_months: number;
  avg_3_months: number | null;
  additional_20: number | null;
  controls: number;
  total_month: number | null;
}

export interface Portafolio {
  period: string;
  label: string;
  months: PortafolioMonth[];
  months_with_data: number;
  avg_months: string[];
  parameters: OrderParameters;
  rows: PortafolioRow[];
  totals: { exams: number; sum_5_months: number; avg_3_months: number; controls: number; total_month: number };
}

export type PlanStatus =
  | 'comprar_urgente' | 'comprar' | 'suficiente' | 'sin_receta' | 'sin_rendimiento' | 'sin_datos' | 'se_remite';

export interface PlanRow {
  procedure_id: number;
  cups: string;
  name: string;
  section: string | null;
  needs_review: boolean;
  projected_tests: number | null;
  controls: number;
  total_tests: number | null;
  product_id: number | null;
  product_name: string | null;
  unit: string | null;
  qty_per_test: number | null;
  tests_per_kit: number | null;
  price_per_kit: number | null;
  cost_per_test: number | null;
  total_reagent_value: number | null;
  stock_tests: number | null;
  stock_kits: number | null;
  /** Pruebas que alcanzan con lo que tienen los bacteriólogos (Kardex); ya van dentro de stock_tests */
  holders_tests?: number | null;
  pending_tests: number | null;
  balance_tests: number | null;
  coverage_days: number | null;
  kits_to_buy: number | null;
  purchase_value: number | null;
  shared_with: string[];
  status: PlanStatus;
  main_auto: boolean;
  recipe_products: { product_id: number; name: string }[];
}

export interface PlanReagent {
  product_id: number;
  product_name: string;
  unit: string | null;
  exams: string[];
  demand: number;
  useful_stock: number;
  /** En poder de los bacteriólogos según su Kardex */
  holders_stock: number;
  pending: number;
  per_kit: number;
  kits_to_buy: number;
  purchase_value: number;
}

export interface PurchasePlan {
  period: string;
  label: string;
  months: PortafolioMonth[];
  avg_months: string[];
  parameters: OrderParameters;
  rows: PlanRow[];
  by_reagent: PlanReagent[];
  summary: {
    exams: number;
    urgent: number;
    to_buy: number;
    enough: number;
    no_recipe: number;
    no_yield: number;
    no_data: number;
    referred: number;
    reagents_to_buy: number;
    purchase_value: number;
  };
}
