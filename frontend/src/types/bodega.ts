// ── Kardex digital de bodega (migración 017) ─────────────────────────────────

export type KardexDraftStatus = 'borrador' | 'importado';

export interface KardexDraftRow {
  hoja: string;             // 'DISPOSITIVOS MEDICOS' | 'INSUMOS' | 'REACTIVOS' | 'MEDICAMENTO'
  nombre: string;
  lote: string;
  vencimiento: string | null;
  invima: string;
  fabricante: string;
  proveedor: string;
  saldo_anterior: number;
  total_entradas: number;
  total_salidas: number;
  dias_entradas: Record<string, number>;
  dias_salidas: Record<string, number>;
}

export interface KardexDraft {
  period: string;             // AAAA-MM
  status: KardexDraftStatus;
  rows: KardexDraftRow[];
  updated_at: string | null;
  synced_count_at: string | null;    // ISO timestamp del ultimo conteo fisico sincronizado
  synced_count_name: string | null;  // Nombre del conteo que sincronizo
}

export interface KardexImportResult {
  ok: boolean;
  periodo?: string;
  referencia?: string;
  replace?: boolean;
  summary?: {
    total: number;
    lotes_creados?: number;
    lotes_actualizados?: number;
    movimientos_creados?: number;
    movimientos_borrados?: number;
    errors: number;
    // preview fields
    ok?: number;
    lotes_a_crear?: number;
    lotes_a_actualizar?: number;
  };
  advertencias?: string[];
  errores?: { fila: number; hoja: string; nombre: string; lote: string; error: string }[];
  filas?: object[];
  error?: string;
}

// Bodega (migración 014): solicitudes de reactivos y temperaturas de neveras

export type RequestStatus = 'pendiente' | 'entregada' | 'rechazada' | 'cancelada';

export interface RequestLotOption {
  lot_id: number;
  lot_number: string;
  expiry_date: string;
  days_to_expiry: number;
  available: number;
  warehouse_id: number | null;
  warehouse: string | null;
}

export interface ReagentRequestItem {
  id: number;
  product_id: number;
  product_name: string | null;
  product_code: string | null;
  unit: string | null;
  units_per_presentation: number | null;
  section: string | null;
  quantity: number;
  delivered_quantity: number;
  deliveries: { lot_id: number; lot_number: string | null; quantity: number }[];
  /** Solo en el detalle de una pendiente, para quien entrega: lotes FEFO */
  lots?: RequestLotOption[];
}

export interface ReagentRequest {
  id: number;
  number: string;
  status: RequestStatus;
  notes: string | null;
  requested_by_id: string;
  requested_by: string | null;
  section_id: number | null;
  section: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  resolution_notes: string | null;
  items: ReagentRequestItem[];
}

export interface RequestInput {
  items: { product_id: number; quantity: number }[];
  notes: string | null;
}

export interface DeliverInput {
  lines: { item_id: number; lot_id: number; quantity: number }[];
  notes: string | null;
}

export type Shift = 'am' | 'pm';

export interface Fridge {
  id: number;
  name: string;
  location: string | null;
  min: number | null;
  max: number | null;
}

export interface TemperatureReading {
  id: number;
  warehouse_id: number;
  reading_date: string;
  shift: Shift;
  temperature: number;
  min_allowed: number | null;
  max_allowed: number | null;
  out_of_range: boolean;
  action_taken: string | null;
  recorded_by: string | null;
  recorded_at: string;
  corrected_by: string | null;
  corrected_at: string | null;
  correction_reason: string | null;
}

export interface TemperatureSheet {
  year: number;
  month: number;
  period: string;
  days: number;
  shifts: Record<Shift, string>;
  warehouses: (Fridge & {
    days: { day: number; am: TemperatureReading | null; pm: TemperatureReading | null }[];
    readings: number;
    expected: number;
    missing: number;
    out_of_range: number;
    min_read: number | null;
    max_read: number | null;
  })[];
}

export interface TemperatureInput {
  warehouse_id: number;
  reading_date?: string | null;
  shift: Shift;
  temperature: number;
  action_taken: string | null;
}

export interface TemperatureToday {
  date: string;
  missing: { warehouse_id: number; warehouse: string; shift: Shift; shift_label: string }[];
}

// Secciones con control de ambiente (migración 025)
export interface SectionArea {
  id: number;
  name: string;
  temp_min: number | null;
  temp_max: number | null;
  humidity_min: number | null;
  humidity_max: number | null;
}

export interface SectionEnvReading {
  id: number;
  section_id: number;
  reading_date: string;
  shift: Shift;
  temperature: number | null;
  humidity: number | null;
  temp_out_of_range: boolean;
  humidity_out_of_range: boolean;
  out_of_range: boolean;
  action_taken: string | null;
  recorded_by: string | null;
  recorded_at: string;
  corrected_by: string | null;
  corrected_at: string | null;
  correction_reason: string | null;
}

export interface SectionEnvSheet {
  year: number;
  month: number;
  period: string;
  days: number;
  shifts: Record<Shift, string>;
  sections: (SectionArea & {
    days: { day: number; am: SectionEnvReading | null; pm: SectionEnvReading | null }[];
    readings: number;
    expected: number;
    missing: number;
    out_of_range: number;
    min_temp: number | null;
    max_temp: number | null;
    min_humidity: number | null;
    max_humidity: number | null;
  })[];
}

export interface SectionEnvInput {
  section_id: number;
  reading_date?: string | null;
  shift: Shift;
  temperature: number | null;
  humidity: number | null;
  action_taken: string | null;
}

export interface SectionEnvToday {
  date: string;
  missing: { section_id: number; section: string; shift: Shift; shift_label: string }[];
}

// Avisos y facturas (migración 015)
export type NoticeKind = 'por_agotarse' | 'faltante' | 'factura' | 'factura_bacteriologo' | 'pedido_aprobacion' | 'otro';

export interface SupplyNotice {
  id: number;
  kind: NoticeKind;
  priority: 'normal' | 'importante';
  target_roles: string[];
  message: string;
  status: 'abierto' | 'atendido';
  parent_id: number | null;
  product_id: number | null;
  product_name: string | null;
  unit: string | null;
  useful_stock: number | null;
  section_id: number | null;
  section: string | null;
  purchase_order_id: number | null;
  order_number: string | null;
  order_status: string | null;
  order_note: string | null;
  invoice_id: number | null;
  invoice_file: string | null;
  invoice_number: string | null;
  created_by_id: string;
  created_by: string | null;
  created_by_role: string | null;
  created_at: string;
  attended_by: string | null;
  attended_at: string | null;
  response: string | null;
  can_attend: boolean;
  can_escalate: boolean;
}

export interface NoticeInput {
  kind: 'por_agotarse' | 'faltante';
  message: string;
  product_id?: number | null;
}

export interface PurchaseInvoice {
  id: number;
  purchase_order_id: number | null;
  order_number: string | null;
  order_status: string | null;
  order_note: string | null;
  supplier: string | null;
  invoice_number: string | null;
  file_name: string;
  content_type: string;
  size_bytes: number;
  notes: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
}

