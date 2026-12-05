import { Star } from 'lucide-react';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import type { AuditCategory, IncidentSeverity, IncidentType, OrderStatus, RatingLevel, SupplierIncident, SupplierRating } from '@/types';

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: BadgeTone }> = {
  borrador: { label: 'Borrador', tone: 'neutral' },
  pendiente_aprobacion: { label: 'Pendiente de aprobación', tone: 'warning' },
  aprobado: { label: 'Aprobado', tone: 'info' },
  enviado: { label: 'Enviado al proveedor', tone: 'info' },
  parcialmente_recibido: { label: 'Parcialmente recibido', tone: 'high' },
  recibido: { label: 'Recibido', tone: 'success' },
  cancelado: { label: 'Cancelado', tone: 'danger' },
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { label, tone } = ORDER_STATUS[status];
  return (
    <Badge tone={tone} icon={status !== 'borrador'}>
      {label}
    </Badge>
  );
}

export const INCIDENT_TYPES: Record<IncidentType, string> = {
  entrega_tardia: 'Entrega tardía',
  producto_danado: 'Producto dañado',
  cantidad_incorrecta: 'Cantidad incorrecta',
  producto_vencido: 'Producto vencido o próximo a vencer',
  oportunidad_entrega: 'Oportunidad en la entrega',
  cantidad_entrega: 'Cantidad entregada',
  mantenimiento_preventivo: 'Mantenimiento preventivo de equipos',
  condiciones_transporte: 'Condiciones de transporte',
  calidad_insumos: 'Calidad de los insumos',
  calidad_lote_produccion: 'Calidad del lote de producción',
  asesoria_control_calidad: 'Asesoría en control de calidad',
  oportunidad_resultados: 'Oportunidad en resultados (externos)',
  facturacion: 'Facturación',
  otro: 'Otro',
  oportunidad: 'Oportunidad',
  calidad: 'Calidad',
  ninguno: 'Sin incidente',
};

/** Texto del tipo de un incidente: "PROV8000 — sub criterio" si tiene código SKYLAB; si no, el tipo antiguo. */
export function incidentTypeLabel(i: Pick<SupplierIncident, 'incident_type' | 'incident_type_code' | 'incident_type_name'>) {
  return i.incident_type_code ? `${i.incident_type_code} — ${i.incident_type_name}` : INCIDENT_TYPES[i.incident_type] ?? i.incident_type;
}

export const INCIDENT_SEVERITY: Record<IncidentSeverity, { label: string; tone: BadgeTone }> = {
  baja: { label: 'Baja', tone: 'info' },
  media: { label: 'Media', tone: 'warning' },
  alta: { label: 'Alta', tone: 'high' },
  critica: { label: 'Crítica', tone: 'danger' },
};

export function IncidentSeverityBadge({ severity }: { severity: IncidentSeverity }) {
  const { label, tone } = INCIDENT_SEVERITY[severity];
  return (
    <Badge tone={tone} icon>
      {label}
    </Badge>
  );
}

const RATING: Record<RatingLevel, { label: string; tone: BadgeTone }> = {
  bueno: { label: 'Bueno', tone: 'success' },
  regular: { label: 'Regular', tone: 'warning' },
  malo: { label: 'Malo', tone: 'danger' },
};

/** Calificación 1–5 con estrellas + nivel en texto (nunca solo color). */
export function RatingBadge({ rating, compact = false }: { rating: SupplierRating; compact?: boolean }) {
  const { label, tone } = RATING[rating.level];
  const full = Math.round(rating.score);
  const title = `Calificación ${rating.score.toLocaleString('es-CO')} de 5 · ${rating.incidents_12m} ${
    rating.incidents_12m === 1 ? 'incidente' : 'incidentes'
  } en los últimos 12 meses`;
  return (
    <span className="inline-flex items-center gap-2" title={title}>
      <span className="flex" aria-hidden>
        {[1, 2, 3, 4, 5].map((n) => (
          <Star key={n} className={n <= full ? 'h-4 w-4 fill-amber-400 text-amber-400' : 'h-4 w-4 text-slate-300'} />
        ))}
      </span>
      <span className="sr-only">{title}</span>
      {!compact && (
        <Badge tone={tone}>
          {label} · {rating.score.toLocaleString('es-CO', { minimumFractionDigits: 1 })}
        </Badge>
      )}
    </span>
  );
}

export const AUDIT_CATEGORIES: Record<AuditCategory, string> = {
  inventario: 'Inventario',
  examenes: 'Exámenes',
  costeo: 'Costeo',
  contratos: 'Contratos',
  pedidos: 'Pedidos',
  proveedores: 'Proveedores',
  usuarios: 'Usuarios',
  reportes: 'Reportes',
  kardex: 'Kardex',
  produccion: 'Producción y cierre',
  configuracion: 'Configuración',
};

export const AUDIT_ACTIONS: Record<string, string> = {
  create: 'Creación',
  update: 'Modificación',
  delete: 'Eliminación',
  deactivate: 'Desactivación',
  login: 'Inicio de sesión',
  logout: 'Cierre de sesión',
  login_failed: 'Intento fallido de inicio de sesión',
  change_password: 'Cambio de contraseña',
  expire: 'Vencimiento automático',
  resolve: 'Resolución',
  export: 'Descarga',
  generate: 'Generación',
  submit: 'Envío a aprobación',
  approve: 'Aprobación',
  reject: 'Rechazo',
  receive: 'Recepción',
  deliver: 'Entrega',
  notify: 'Aviso',
  attend: 'Atendido',
  upload: 'Subida de archivo',
  cancel: 'Cancelación',
  add_product: 'Producto agregado al catálogo',
  remove_product: 'Producto quitado del catálogo',
  report_incident: 'Incidente registrado',
  resolve_incident: 'Incidente resuelto',
  update_incident: 'Incidente modificado',
  entrada: 'Entrada',
  salida: 'Salida',
  ajuste_entrada: 'Ajuste (+)',
  ajuste_salida: 'Ajuste (−) / descarte',
  devolucion: 'Devolución',
  traslado_salida: 'Traslado (salida)',
  traslado_entrada: 'Traslado (entrada)',
  send: 'Envío al proveedor',
  close_period: 'Cierre de período',
  reopen_period: 'Reapertura de período',
  void: 'Anulación',
  justify: 'Justificación',
  import: 'Importación',
  confirm: 'Confirmación',
  reset_password: 'Restablecer contraseña',
  calculate: 'Cálculo',
};

/** Nombres legibles de los campos en la tabla "antes / después". */
export const FIELD_LABELS: Record<string, string> = {
  name: 'Nombre',
  status: 'Estado',
  quantity: 'Cantidad',
  unit_price: 'Precio unitario',
  notes: 'Notas',
  reason: 'Motivo',
  motivo: 'Motivo',
  lot_number: 'Número de lote',
  expiry_date: 'Vencimiento',
  manufacture_date: 'Fabricación',
  stock_minimum: 'Stock mínimo',
  stock_maximum: 'Stock máximo',
  agreed_rate: 'Tarifa pactada',
  is_active: 'Activo',
  total: 'Total',
  total_cost: 'Costo total',
  resolution: 'Resolución',
  severity: 'Severidad',
  description: 'Descripción',
  supplier_id: 'Proveedor',
  product_id: 'Producto',
  procedure_id: 'Procedimiento',
  contract_id: 'Contrato',
  tax_rate: 'IVA (%)',
  expected_delivery: 'Entrega esperada',
  items: 'Ítems',
  email: 'Correo',
  role: 'Rol',
  business_name: 'Empresa',
  contact_name: 'Contacto',
  code: 'Código',
  nit: 'NIT',
  phone: 'Teléfono',
  city: 'Ciudad',
  lead_time_days: 'Días de entrega',
  supplier_sku: 'Referencia del proveedor',
  initial_quantity: 'Cantidad inicial',
  unit_cost: 'Costo unitario',
  warehouse_id: 'Bodega',
  invoice_number: 'Factura',
  incident_type: 'Tipo de incidente',
  incident_id: 'Incidente',
  order_id: 'Pedido',
  reporte: 'Reporte',
  archivo: 'Archivo',
  filtros: 'Filtros',
  lotes: 'Lotes',
  factura: 'Factura',
  bodega: 'Bodega',
  lineas: 'Líneas recibidas',
  resuelto: 'Resuelto',
  generado: 'Generado automáticamente',
  action_taken: 'Acción tomada',
};

export function fieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? key.replace(/_/g, ' ');
}
