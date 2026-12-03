-- Migración 005: proveedores (catálogo e incidentes), pedidos de compra y auditoría legible.
--   psql -U vitalab -d vitalab_db -f database/migrations/005_suppliers_purchase_orders_audit.sql
--
-- La tabla suppliers ya existía (los lotes la referencian) y usa ids enteros como el resto
-- del esquema: se EXTIENDE en vez de recrearla. Equivalencias con el requerimiento:
--   empresa = business_name · nombre de contacto = contact_name · código = code (nuevo)
-- audit_log también existía: se agregan description y user_email y se amplía action.
--
-- Reversión (pierde los datos nuevos):
--   DROP TABLE supplier_incidents, purchase_order_items, purchase_orders, supplier_products;
--   ALTER TABLE lots DROP COLUMN purchase_order_item_id;
--   DROP TYPE order_status;
--   ALTER TABLE suppliers DROP COLUMN code;
--   ALTER TABLE audit_log DROP COLUMN description, DROP COLUMN user_email;

BEGIN;

-- ---------------------------------------------------------------------------
-- Proveedores: código obligatorio y único (PROV-001…) para los existentes
-- ---------------------------------------------------------------------------
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS code VARCHAR(20);
UPDATE suppliers SET code = 'PROV-' || lpad(id::text, 3, '0') WHERE code IS NULL;
ALTER TABLE suppliers ALTER COLUMN code SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_code ON suppliers (upper(code));

-- Qué productos se consiguen con cada proveedor (precio en la unidad de medida del producto,
-- igual que lots.unit_cost)
CREATE TABLE IF NOT EXISTS supplier_products (
    id SERIAL PRIMARY KEY,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    supplier_sku VARCHAR(50),
    unit_price NUMERIC(14,2),
    lead_time_days INTEGER,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_supplier_product UNIQUE (supplier_id, product_id),
    CONSTRAINT chk_sp_price CHECK (unit_price IS NULL OR unit_price > 0),
    CONSTRAINT chk_sp_lead CHECK (lead_time_days IS NULL OR lead_time_days >= 0)
);
CREATE INDEX IF NOT EXISTS idx_supplier_products_product ON supplier_products(product_id);

-- ---------------------------------------------------------------------------
-- Pedidos de compra
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE order_status AS ENUM (
        'borrador', 'pendiente_aprobacion', 'aprobado', 'parcialmente_recibido', 'recibido', 'cancelado'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS purchase_orders (
    id SERIAL PRIMARY KEY,
    order_number VARCHAR(20) NOT NULL UNIQUE,      -- PO-2026-0001 (consecutivo por año)
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    status order_status NOT NULL DEFAULT 'borrador',
    notes TEXT,
    tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0,      -- IVA en % (0 si no aplica)
    subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
    tax NUMERIC(14,2) NOT NULL DEFAULT 0,
    total NUMERIC(14,2) NOT NULL DEFAULT 0,
    requested_by UUID NOT NULL REFERENCES users(id),
    submitted_at TIMESTAMPTZ,
    approved_by UUID REFERENCES users(id),
    approved_at TIMESTAMPTZ,
    rejection_reason TEXT,                         -- último motivo de rechazo
    cancelled_by UUID REFERENCES users(id),
    cancelled_at TIMESTAMPTZ,
    cancel_reason TEXT,
    expected_delivery DATE,
    received_at TIMESTAMPTZ,                       -- última recepción
    generated BOOLEAN NOT NULL DEFAULT false,      -- creado desde el pedido sugerido
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_po_tax_rate CHECK (tax_rate >= 0 AND tax_rate <= 100)
);
CREATE INDEX IF NOT EXISTS idx_po_supplier ON purchase_orders(supplier_id);
CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_po_created ON purchase_orders(created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_order_items (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity NUMERIC(12,4) NOT NULL,               -- en la unidad de medida del producto
    unit_price NUMERIC(14,2) NOT NULL,
    total_price NUMERIC(14,2) NOT NULL,
    quantity_received NUMERIC(12,4) NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_po_item_product UNIQUE (order_id, product_id),
    CONSTRAINT chk_poi_qty CHECK (quantity > 0),
    CONSTRAINT chk_poi_price CHECK (unit_price > 0),
    CONSTRAINT chk_poi_received CHECK (quantity_received >= 0)
);
CREATE INDEX IF NOT EXISTS idx_poi_order ON purchase_order_items(order_id);

-- Trazabilidad: de qué ítem de pedido salió cada lote recibido
ALTER TABLE lots ADD COLUMN IF NOT EXISTS purchase_order_item_id INTEGER REFERENCES purchase_order_items(id);
CREATE INDEX IF NOT EXISTS idx_lots_po_item ON lots(purchase_order_item_id) WHERE purchase_order_item_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Incidentes con proveedores
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS supplier_incidents (
    id SERIAL PRIMARY KEY,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    order_id INTEGER REFERENCES purchase_orders(id),
    lot_id INTEGER REFERENCES lots(id),
    incident_type VARCHAR(50) NOT NULL,
    severity VARCHAR(20) NOT NULL,
    description TEXT NOT NULL,
    resolution TEXT,
    resolved_at TIMESTAMPTZ,
    resolved_by UUID REFERENCES users(id),
    reported_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_incident_type CHECK (incident_type IN
        ('entrega_tardia', 'producto_danado', 'cantidad_incorrecta', 'producto_vencido', 'otro')),
    CONSTRAINT chk_incident_severity CHECK (severity IN ('baja', 'media', 'alta', 'critica'))
);
CREATE INDEX IF NOT EXISTS idx_incidents_supplier ON supplier_incidents(supplier_id, created_at DESC);

-- updated_at automático (misma función que el resto de tablas)
DROP TRIGGER IF EXISTS trg_supplier_products_updated ON supplier_products;
CREATE TRIGGER trg_supplier_products_updated BEFORE UPDATE ON supplier_products
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();
DROP TRIGGER IF EXISTS trg_purchase_orders_updated ON purchase_orders;
CREATE TRIGGER trg_purchase_orders_updated BEFORE UPDATE ON purchase_orders
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();
DROP TRIGGER IF EXISTS trg_supplier_incidents_updated ON supplier_incidents;
CREATE TRIGGER trg_supplier_incidents_updated BEFORE UPDATE ON supplier_incidents
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ---------------------------------------------------------------------------
-- Auditoría: descripción legible en español, email del usuario y búsqueda por texto
-- ---------------------------------------------------------------------------
ALTER TABLE audit_log ALTER COLUMN action TYPE VARCHAR(100);
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS user_email VARCHAR(200);
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS description TEXT;

UPDATE audit_log a SET user_email = u.email FROM users u WHERE u.id = a.user_id AND a.user_email IS NULL;

-- Registros anteriores a esta migración: descripción genérica a partir de acción y entidad
UPDATE audit_log a SET description = concat_ws(' ',
    coalesce(u.full_name, 'Sistema'),
    CASE a.action
        WHEN 'create' THEN 'creó' WHEN 'update' THEN 'modificó' WHEN 'delete' THEN 'eliminó'
        WHEN 'login' THEN 'inició sesión' WHEN 'login_failed' THEN 'intentó iniciar sesión sin éxito'
        WHEN 'expire' THEN 'marcó como vencido' WHEN 'resolve' THEN 'resolvió'
        WHEN 'export' THEN 'descargó' ELSE a.action END,
    CASE WHEN a.action IN ('login', 'login_failed') THEN NULL ELSE
    CASE a.entity_type
        WHEN 'product' THEN 'el producto' WHEN 'lot' THEN 'el lote' WHEN 'procedure_log' THEN 'el examen'
        WHEN 'procedure' THEN 'el procedimiento' WHEN 'procedure_recipe' THEN 'un ítem de receta'
        WHEN 'contract' THEN 'el contrato' WHEN 'contract_rate' THEN 'una tarifa de contrato'
        WHEN 'overhead_cost' THEN 'el costo indirecto' WHEN 'user' THEN 'el usuario'
        WHEN 'report' THEN 'el reporte' WHEN 'system_config' THEN 'la configuración'
        WHEN 'alert' THEN 'la alerta' ELSE a.entity_type END END,
    coalesce(a.new_values->>'name', a.new_values->>'lot_number', a.new_values->>'reporte',
             a.new_values->>'entity_name', a.new_values->>'email'),
    CASE WHEN a.entity_id IS NOT NULL AND a.entity_type <> 'user' THEN '#' || a.entity_id END
) || '.'
FROM audit_log a2 LEFT JOIN users u ON u.id = a2.user_id
WHERE a2.id = a.id AND a.description IS NULL;

ALTER TABLE audit_log ALTER COLUMN description SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_description ON audit_log USING gin (to_tsvector('spanish', description));

COMMIT;
