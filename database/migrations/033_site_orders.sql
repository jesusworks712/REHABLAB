-- Migración 033: Pedidos a sedes (IPS Nueva Popayán, Piendamó, Timbío, VPH, Rosas)
-- Jair prepara pedidos mensuales de insumos para cada sede.

BEGIN;

-- Sedes del laboratorio
CREATE TABLE IF NOT EXISTS site_locations (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    address VARCHAR(255),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Catálogo de productos para pedidos a sedes (separado del inventario principal)
CREATE TABLE IF NOT EXISTS site_products (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    presentation VARCHAR(150),
    default_supplier VARCHAR(100),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(name)
);

-- Pedidos a sedes
CREATE TABLE IF NOT EXISTS site_orders (
    id SERIAL PRIMARY KEY,
    order_number VARCHAR(20) NOT NULL UNIQUE,
    site_location_id INTEGER NOT NULL REFERENCES site_locations(id),
    year INTEGER NOT NULL,
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    status VARCHAR(20) NOT NULL DEFAULT 'borrador'
        CHECK (status IN ('borrador','enviado','entregado','cancelado')),
    notes TEXT,
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    delivered_by UUID REFERENCES users(id),
    UNIQUE(site_location_id, year, month)
);

-- Ítems del pedido
CREATE TABLE IF NOT EXISTS site_order_items (
    id SERIAL PRIMARY KEY,
    site_order_id INTEGER NOT NULL REFERENCES site_orders(id) ON DELETE CASCADE,
    site_product_id INTEGER NOT NULL REFERENCES site_products(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    quantity_delivered INTEGER,
    notes VARCHAR(255),
    UNIQUE(site_order_id, site_product_id)
);

-- Secuencia para número de pedido SEDE-AAAA-NNNN
CREATE SEQUENCE IF NOT EXISTS site_order_number_seq START 1;

-- Índices
CREATE INDEX IF NOT EXISTS idx_site_orders_location ON site_orders(site_location_id);
CREATE INDEX IF NOT EXISTS idx_site_orders_period ON site_orders(year, month);
CREATE INDEX IF NOT EXISTS idx_site_order_items_order ON site_order_items(site_order_id);
CREATE INDEX IF NOT EXISTS idx_site_products_active ON site_products(is_active) WHERE is_active;

-- Sembrar las sedes
INSERT INTO site_locations (name) VALUES
    ('IPS Nueva Popayán'),
    ('Sede Piendamó'),
    ('Sede Timbío'),
    ('VPH Popayán'),
    ('Sede Rosas')
ON CONFLICT (name) DO NOTHING;

COMMIT;
