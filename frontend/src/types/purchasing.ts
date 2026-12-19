// --- Proveedores, pedidos de compra y auditoría (se reexportan desde types/index.ts) ---

export type IncidentType =
  | 'entrega_tardia' | 'producto_danado' | 'cantidad_incorrecta' | 'producto_vencido'
  | 'oportunidad_entrega' | 'cantidad_entrega' | 'mantenimiento_preventivo' | 'condiciones_transporte'
  | 'calidad_insumos' | 'calidad_lote_produccion' | 'asesoria_control_calidad' | 'oportunidad_resultados'
  | 'facturacion' | 'otro'
  // Incidentes nuevos (migración 008): la columna antigua guarda la categoría
  | 'oportunidad' | 'calidad' | 'ninguno';
export type IncidentSeverity = 'baja' | 'media' | 'alta' | 'critica';
export type RatingLevel = 'bueno' | 'regular' | 'malo';

export interface SupplierRating {
  score: number;
  level: RatingLevel;
  incidents_12m: number;
}

export interface SupplierInput {
  code: string;
  business_name: string;
  trade_name: string | null;
  contact_name: string | null;
  nit: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  department: string | null;
  payment_terms_days: number;
  notes: string | null;
  is_active: boolean;
}

export interface SupplierBase extends SupplierInput {
  id: number;
  created_at: string;
  updated_at: string;
}

export interface SupplierListItem extends SupplierBase {
  products_count: number;
  open_incidents: number;
  orders_count: number;
  rating: SupplierRating;
}

export interface SupplierProduct {
  id: number;
  supplier_id: number;
  product_id: number;
  product_name: string;
  internal_code: string | null;
  unit: string | null;
  presentation: string | null;
  supplier_sku: string | null;
  unit_price: number | null;
  lead_time_days: number | null;
  notes: string | null;
  updated_at: string;
}

export interface SupplierProductInput {
  product_id: number;
  supplier_sku: string | null;
  unit_price: number | null;
  lead_time_days: number | null;
  notes: string | null;
}

export interface SupplierIncident {
  id: number;
  supplier_id: number;
  supplier_name: string;
  order_id: number | null;
  order_number: string | null;
  lot_id: number | null;
  lot_number: string | null;
  incident_type: IncidentType;
  incident_type_id: number | null;
  incident_type_code: string | null;
  incident_type_name: string | null;
  incident_category: IncidentCategory | null;
  severity: IncidentSeverity;
  description: string;
  evidence: string | null;
  corrective_action: string | null;
  due_date: string | null;
  responsible: string | null;
  resolution: string | null;
  resolved_at: string | null;
  resolved_by_name: string | null;
  reported_by_name: string | null;
  created_at: string;
  evidence_count: number;
  evidence_files: EvidenceFile[];
}

export interface EvidenceFile {
  id: number;
  file_name: string;
  content_type: string;
  size_bytes: number;
  caption: string | null;
  uploaded_at: string;
}

export type IncidentCategory = 'Oportunidad' | 'Calidad' | 'Ninguno';

export interface IncidentTypeItem {
  id: number;
  code: string;
  category: IncidentCategory;
  sub_criterion: string;
  observations: string | null;
}

export interface IncidentTypeGroup {
  category: IncidentCategory;
  types: IncidentTypeItem[];
}

export interface IncidentInput {
  incident_type_id: number;
  severity: IncidentSeverity;
  description: string;
  order_id: number | null;
  lot_id: number | null;
  evidence?: string | null;
  corrective_action?: string | null;
  due_date?: string | null;
  responsible?: string | null;
}

export interface SupplierOrderRow {
  id: number;
  order_number: string;
  status: OrderStatus;
  created_at: string;
  items_count: number;
  total: number;
  expected_delivery: string | null;
  received_at: string | null;
}

export interface SupplierStats {
  total_orders: number;
  open_orders: number;
  received_orders: number;
  total_amount: number;
  avg_delivery_days: number | null;
  incidents_total: number;
  incidents_open: number;
  rating: SupplierRating;
}

export interface SupplierDetail extends SupplierBase {
  products: SupplierProduct[];
  orders: SupplierOrderRow[];
  incidents: SupplierIncident[];
  stats: SupplierStats;
}

// --- Pedidos de compra ---
export type OrderStatus =
  | 'borrador' | 'pendiente_aprobacion' | 'aprobado' | 'enviado' | 'parcialmente_recibido' | 'recibido' | 'cancelado';

export interface OrderItemInput {
  product_id: number;
  quantity: number;
  unit_price: number;
  presentation?: string | null;
  item_tax_rate?: number;
  notes?: string | null;
}

export interface OrderInput {
  supplier_id: number;
  items: OrderItemInput[];
  notes: string | null;
  expected_delivery: string | null;
  tax_rate: number;
}

export interface OrderListItem {
  id: number;
  order_number: string;
  supplier_id: number;
  supplier_name: string;
  status: OrderStatus;
  items_count: number;
  subtotal: number;
  total: number;
  requested_by_name: string | null;
  created_at: string;
  expected_delivery: string | null;
  generated: boolean;
}

export interface OrderItem {
  id: number;
  product_id: number;
  product_name: string;
  internal_code: string | null;
  skylab_code: string | null;
  unit: string | null;
  presentation: string | null;
  item_tax_rate: number;
  quantity: number;
  unit_price: number;
  total_price: number;
  quantity_received: number;
  pending: number;
  notes: string | null;
  in_supplier_catalog: boolean;
}

export interface ReceivedLot {
  lot_id: number;
  lot_number: string;
  item_id: number;
  product_name: string;
  quantity: number;
  expiry_date: string;
  received_date: string;
  warehouse?: string | null;
  arrival_temperature?: number | null;
}

export interface OrderDetail {
  id: number;
  order_number: string;
  status: OrderStatus;
  supplier: {
    id: number;
    code: string;
    business_name: string;
    contact_name: string | null;
    nit: string | null;
    phone: string | null;
    email: string | null;
    city: string | null;
  };
  notes: string | null;
  tax_rate: number;
  subtotal: number;
  tax: number;
  total: number;
  requested_by: string;
  requested_by_name: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  sent_by_name?: string | null;
  sent_at?: string | null;
  submitted_at: string | null;
  rejection_reason: string | null;
  cancelled_by_name: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  expected_delivery: string | null;
  received_at: string | null;
  generated: boolean;
  created_at: string;
  updated_at: string;
  items: OrderItem[];
  lots: ReceivedLot[];
}

export interface OrderListParams {
  status?: OrderStatus;
  supplier_id?: number;
  fecha_inicio?: string;
  fecha_fin?: string;
  search?: string;
  page?: number;
  per_page?: number;
}

export interface ReceiveLineInput {
  item_id: number;
  quantity: number;
  lot_number: string;
  expiry_date: string;
  manufacture_date?: string | null;
  /** Nevera o bodega de esta línea (si no, la de la recepción) */
  warehouse_id?: number | null;
  /** Temperatura medida al llegar, °C */
  arrival_temperature?: number | null;
}

export interface ReceiveIncidentInput {
  incident_type_id: number;
  severity: IncidentSeverity;
  description: string;
  evidence?: string | null;
}

export interface ReceiveInput {
  lines: ReceiveLineInput[];
  warehouse_id: number;
  invoice_number: string | null;
  notes: string | null;
  /** "¿El pedido presenta incidentes?" = Sí: se registra con la recepción, asociado al pedido */
  incident?: ReceiveIncidentInput | null;
}

export interface GenerateResult {
  orders: OrderListItem[];
  skipped: { product_id: number; product_name: string; reason: string }[];
}

// --- Auditoría ---
export type AuditCategory =
  | 'inventario' | 'examenes' | 'kardex' | 'produccion' | 'costeo' | 'contratos' | 'pedidos' | 'proveedores'
  | 'usuarios' | 'configuracion' | 'reportes';

export interface AuditEntry {
  id: number;
  created_at: string;
  user_id: string | null;
  user_name: string | null;
  user_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  category: AuditCategory | null;
  description: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
}

export interface AuditParams {
  fecha_inicio?: string;
  fecha_fin?: string;
  category?: AuditCategory;
  entity_type?: string;
  entity_id?: string;
  user_id?: string;
  q?: string;
  page?: number;
  per_page?: number;
}

export interface AuditUser {
  id: string;
  full_name: string;
  email: string;
}
