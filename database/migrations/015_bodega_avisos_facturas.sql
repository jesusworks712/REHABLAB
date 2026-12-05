-- =============================================================================
-- 015 — Bodega (2.ª parte): avisos, facturas, temperatura de llegada y Kardex por tipo
--
-- Entrevista a Jair actualizada y Kardex real de Luis Palencia (dic. 2026):
-- - El bacteriólogo avisa de palabra que algo se acaba; Jair avisa a la Dra. Pilar y ella a
--   Elizabeth. supply_notices: avisos entre roles (por_agotarse, faltante, factura, otro) con
--   estado abierto → atendido y respuesta.
-- - Jair entrega la factura a contabilidad con copia a Elizabeth. purchase_invoices: el archivo
--   (PDF o foto) va en la base para que entre en los backups; opcionalmente ligado a un pedido.
-- - Jair mide la temperatura de llegada (termómetro 6 minutos). lots.arrival_temperature.
-- - El Kardex del bacteriólogo agrupa por tipo (reactivos, auxiliares, controles, calibradores,
--   diluyentes, soluciones de lavado, insumos) y muestra la clasificación del riesgo (INVIMA).
--   products.product_type (NULL = sin clasificar) y products.risk_class.
-- =============================================================================

BEGIN;

ALTER TABLE products ADD COLUMN IF NOT EXISTS product_type VARCHAR(30)
    CONSTRAINT chk_product_type CHECK (product_type IN
        ('reactivo', 'reactivo_auxiliar', 'control', 'calibrador', 'diluyente', 'solucion_lavado', 'insumo'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS risk_class VARCHAR(10);

ALTER TABLE lots ADD COLUMN IF NOT EXISTS arrival_temperature NUMERIC(5,2)
    CONSTRAINT chk_lot_arrival_temperature CHECK (arrival_temperature BETWEEN -90 AND 60);

CREATE TABLE IF NOT EXISTS purchase_invoices (
    id SERIAL PRIMARY KEY,
    purchase_order_id INTEGER REFERENCES purchase_orders(id),
    invoice_number VARCHAR(50),
    file_name VARCHAR(255) NOT NULL,
    content_type VARCHAR(100) NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    content BYTEA NOT NULL,
    notes TEXT,
    uploaded_by UUID NOT NULL REFERENCES users(id),
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_purchase_invoices_order ON purchase_invoices(purchase_order_id);

CREATE TABLE IF NOT EXISTS supply_notices (
    id SERIAL PRIMARY KEY,
    kind VARCHAR(20) NOT NULL CHECK (kind IN ('por_agotarse', 'faltante', 'factura', 'otro')),
    priority VARCHAR(10) NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'importante')),
    target_roles TEXT[] NOT NULL CHECK (cardinality(target_roles) > 0),
    message TEXT NOT NULL CHECK (trim(message) <> ''),
    product_id INTEGER REFERENCES products(id),
    section_id INTEGER REFERENCES lab_sections(id),
    purchase_order_id INTEGER REFERENCES purchase_orders(id),
    invoice_id INTEGER REFERENCES purchase_invoices(id),
    parent_id INTEGER REFERENCES supply_notices(id),          -- aviso del que salió (escalado)
    status VARCHAR(10) NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto', 'atendido')),
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    attended_by UUID REFERENCES users(id),
    attended_at TIMESTAMPTZ,
    response TEXT,
    CONSTRAINT chk_notice_attended CHECK ((status = 'abierto') = (attended_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_supply_notices_open ON supply_notices USING GIN (target_roles) WHERE status = 'abierto';
CREATE INDEX IF NOT EXISTS idx_supply_notices_created ON supply_notices(created_at DESC);

COMMIT;
