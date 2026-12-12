-- ============================================================
-- RehabLab - Sistema de Gestión de Laboratorio Clínico
-- Rehabilitar Laboratorio Clínico S.A.S. - Popayán, Colombia
-- Base de datos PostgreSQL
-- ============================================================
-- Versión: 1.0.0
-- Fecha: 2026-12-01
-- ============================================================

-- Extensiones necesarias
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- ESQUEMA: Enums y tipos
-- ============================================================

CREATE TYPE user_role AS ENUM (
    'admin',
    'coordinador',
    'auxiliar',
    'compras',
    'gerencia',
    'auditor'
);

CREATE TYPE movement_type AS ENUM (
    'entrada',
    'salida',
    'ajuste_entrada',
    'ajuste_salida',
    'devolucion'
);

CREATE TYPE lot_status AS ENUM (
    'disponible',
    'agotado',
    'vencido',
    'cuarentena',
    'retirado'
);

CREATE TYPE alert_type AS ENUM (
    'vencimiento_lote',
    'stock_minimo',
    'stock_maximo',
    'vencimiento_invima',
    'sin_movimiento',
    'vencimiento_contrato'
);

CREATE TYPE alert_severity AS ENUM (
    'info',       -- Baja
    'warning',    -- Media
    'high',       -- Alta
    'critical'    -- Crítica
);

CREATE TYPE alert_status AS ENUM (
    'activa',
    'leida',
    'resuelta',
    'ignorada'
);

CREATE TYPE cost_type AS ENUM (
    'directo',
    'indirecto',
    'mano_de_obra'
);

CREATE TYPE overhead_category AS ENUM (
    'mano_de_obra',
    'servicios_publicos',
    'depreciacion_equipos',
    'mantenimiento',
    'administrativos'
);

CREATE TYPE contract_status AS ENUM (
    'activo',
    'suspendido',
    'vencido',
    'terminado'
);

CREATE TYPE invima_status AS ENUM (
    'vigente',
    'por_vencer',
    'vencido',
    'no_aplica'
);

-- ============================================================
-- TABLA: Usuarios y autenticación
-- ============================================================

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(200) NOT NULL,
    role user_role NOT NULL DEFAULT 'auxiliar',
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_login TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_role ON users(role);

-- ============================================================
-- TABLA: Secciones del laboratorio
-- ============================================================
-- Química, Hematología, Microbiología, Inmunología, etc.

CREATE TABLE lab_sections (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    code VARCHAR(20) UNIQUE,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- TABLA: Unidades de medida
-- ============================================================

CREATE TABLE measurement_units (
    id SERIAL PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,       -- 'mililitro', 'unidad', 'gramo'
    abbreviation VARCHAR(10) NOT NULL UNIQUE, -- 'ml', 'und', 'g'
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- TABLA: Proveedores
-- ============================================================

CREATE TABLE suppliers (
    id SERIAL PRIMARY KEY,
    code VARCHAR(20) NOT NULL,             -- Código del proveedor (PROV-001)
    nit VARCHAR(20) UNIQUE,                -- NIT colombiano
    business_name VARCHAR(200) NOT NULL,   -- Razón social (empresa)
    trade_name VARCHAR(200),               -- Nombre comercial
    contact_name VARCHAR(200),             -- Nombre de contacto
    phone VARCHAR(50),
    email VARCHAR(255),
    address TEXT,
    city VARCHAR(100),
    department VARCHAR(100),               -- Departamento (Colombia)
    payment_terms_days INTEGER DEFAULT 30,
    notes TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_suppliers_nit ON suppliers(nit);
CREATE UNIQUE INDEX uq_suppliers_code ON suppliers (upper(code));

-- ============================================================
-- TABLA: Productos / Insumos
-- ============================================================
-- Catálogo maestro de reactivos, insumos y materiales

CREATE TABLE products (
    id SERIAL PRIMARY KEY,
    internal_code VARCHAR(50) UNIQUE,          -- Código interno del laboratorio
    skylab_code VARCHAR(50),                   -- Código en SKYLAB para referencia cruzada
    name VARCHAR(300) NOT NULL,
    generic_name VARCHAR(300),
    brand VARCHAR(100),
    active_ingredient VARCHAR(200),
    presentation VARCHAR(200),                 -- 'Fco x 1000 ml', 'Kit 4 x 2.0 ml', etc.
    concentration VARCHAR(100),                -- '0.1%', '10%', etc.
    section_id INTEGER REFERENCES lab_sections(id),
    unit_id INTEGER REFERENCES measurement_units(id),
    units_per_presentation NUMERIC(10,2) DEFAULT 1,  -- Cuántas unidades trae cada presentación

    -- Control de stock
    stock_minimum NUMERIC(12,4) DEFAULT 0,     -- Stock mínimo para alertas
    stock_maximum NUMERIC(12,4),               -- Stock máximo sugerido
    reorder_point NUMERIC(12,4),               -- Punto de reorden

    -- Registro sanitario INVIMA
    invima_registry VARCHAR(100),
    invima_expiry_date DATE,
    invima_status invima_status DEFAULT 'no_aplica',

    -- Clasificación
    is_reagent BOOLEAN DEFAULT false,          -- Es reactivo (vs insumo general)
    is_controlled BOOLEAN DEFAULT false,       -- Requiere control especial
    requires_refrigeration BOOLEAN DEFAULT false,
    storage_temperature_min NUMERIC(5,2),      -- °C
    storage_temperature_max NUMERIC(5,2),      -- °C

    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_products_section ON products(section_id);
CREATE INDEX idx_products_internal_code ON products(internal_code);
CREATE INDEX idx_products_skylab_code ON products(skylab_code);
CREATE INDEX idx_products_invima_expiry ON products(invima_expiry_date) WHERE invima_expiry_date IS NOT NULL;

-- ============================================================
-- TABLA: Bodegas / Ubicaciones de almacenamiento
-- ============================================================

CREATE TABLE warehouses (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,        -- 'Bodega Principal', 'Nevera Hematología'
    location VARCHAR(200),
    temperature_controlled BOOLEAN DEFAULT false,
    temperature_min NUMERIC(5,2),
    temperature_max NUMERIC(5,2),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- TABLA: Lotes
-- ============================================================
-- Cada ingreso de producto genera un lote con su propio precio y vencimiento

CREATE TABLE lots (
    id SERIAL PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    lot_number VARCHAR(100) NOT NULL,
    supplier_id INTEGER REFERENCES suppliers(id),
    warehouse_id INTEGER REFERENCES warehouses(id),

    -- Cantidades
    initial_quantity NUMERIC(12,4) NOT NULL,
    current_quantity NUMERIC(12,4) NOT NULL DEFAULT 0,

    -- Precios
    unit_cost NUMERIC(14,4) NOT NULL,          -- Costo por unidad de medida
    purchase_price NUMERIC(14,2),              -- Precio total de compra del lote
    invoice_number VARCHAR(50),                -- Número de factura

    -- Fechas
    manufacture_date DATE,
    expiry_date DATE NOT NULL,
    received_date DATE NOT NULL DEFAULT CURRENT_DATE,

    -- Estado
    status lot_status NOT NULL DEFAULT 'disponible',

    -- Trazabilidad
    certificate_of_analysis BOOLEAN DEFAULT false,
    notes TEXT,

    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_lot_product UNIQUE (product_id, lot_number),
    CONSTRAINT chk_quantity_positive CHECK (initial_quantity > 0),
    CONSTRAINT chk_current_quantity CHECK (current_quantity >= 0),
    CONSTRAINT chk_unit_cost_positive CHECK (unit_cost > 0),
    CONSTRAINT chk_expiry_after_manufacture CHECK (
        manufacture_date IS NULL OR expiry_date > manufacture_date
    )
);

CREATE INDEX idx_lots_product ON lots(product_id);
CREATE INDEX idx_lots_expiry ON lots(expiry_date);
CREATE INDEX idx_lots_status ON lots(status);
CREATE INDEX idx_lots_warehouse ON lots(warehouse_id);
-- Índice para FEFO: buscar lotes disponibles ordenados por vencimiento
CREATE INDEX idx_lots_fefo ON lots(product_id, expiry_date) WHERE status = 'disponible' AND current_quantity > 0;

-- ============================================================
-- TABLA: Movimientos de inventario
-- ============================================================
-- Registro de CADA entrada y salida. Es el corazón de la trazabilidad.

CREATE TABLE inventory_movements (
    id BIGSERIAL PRIMARY KEY,
    lot_id INTEGER NOT NULL REFERENCES lots(id),
    movement_type movement_type NOT NULL,
    quantity NUMERIC(12,4) NOT NULL,            -- Siempre positiva; el tipo indica dirección
    unit_cost_at_movement NUMERIC(14,4),        -- Costo unitario al momento del movimiento

    -- Contexto del movimiento
    reason TEXT,                                -- Motivo (para ajustes)
    reference_document VARCHAR(100),            -- Factura, remisión, etc.
    warehouse_id INTEGER REFERENCES warehouses(id),

    -- Vínculo con procedimiento (cuando es salida por consumo)
    procedure_log_id BIGINT,                    -- FK a procedure_logs, se agrega después

    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_movement_quantity CHECK (quantity > 0)
);

CREATE INDEX idx_movements_lot ON inventory_movements(lot_id);
CREATE INDEX idx_movements_type ON inventory_movements(movement_type);
CREATE INDEX idx_movements_date ON inventory_movements(created_at);
CREATE INDEX idx_movements_procedure ON inventory_movements(procedure_log_id) WHERE procedure_log_id IS NOT NULL;

-- ============================================================
-- TABLA: Stock actual (vista materializada para consultas rápidas)
-- ============================================================
-- Se recalcula periódicamente o con trigger

CREATE MATERIALIZED VIEW mv_current_stock AS
SELECT
    p.id AS product_id,
    p.internal_code,
    p.name AS product_name,
    p.section_id,
    s.name AS section_name,
    p.stock_minimum,
    p.stock_maximum,
    COALESCE(SUM(l.current_quantity), 0) AS total_stock,
    COUNT(l.id) FILTER (WHERE l.status = 'disponible' AND l.current_quantity > 0) AS active_lots,
    MIN(l.expiry_date) FILTER (WHERE l.status = 'disponible' AND l.current_quantity > 0) AS nearest_expiry,
    -- Costo promedio ponderado
    CASE
        WHEN SUM(l.current_quantity) > 0
        THEN SUM(l.current_quantity * l.unit_cost) / SUM(l.current_quantity)
        ELSE 0
    END AS weighted_avg_cost
FROM products p
LEFT JOIN lots l ON l.product_id = p.id AND l.status = 'disponible'
LEFT JOIN lab_sections s ON s.id = p.section_id
WHERE p.is_active = true
GROUP BY p.id, p.internal_code, p.name, p.section_id, s.name, p.stock_minimum, p.stock_maximum;

CREATE UNIQUE INDEX idx_mv_stock_product ON mv_current_stock(product_id);

-- ============================================================
-- TABLA: Procedimientos / Exámenes (CUPS)
-- ============================================================

CREATE TABLE procedures (
    id SERIAL PRIMARY KEY,
    cups_code VARCHAR(20) NOT NULL UNIQUE,     -- Código CUPS colombiano
    name VARCHAR(300) NOT NULL,
    description TEXT,
    section_id INTEGER REFERENCES lab_sections(id),

    -- Tiempos para costeo de mano de obra
    estimated_minutes INTEGER,                  -- Tiempo estimado por procedimiento
    requires_specialist BOOLEAN DEFAULT false,  -- Requiere bacteriólogo vs auxiliar

    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_procedures_cups ON procedures(cups_code);
CREATE INDEX idx_procedures_section ON procedures(section_id);

-- ============================================================
-- TABLA: Recetas de consumo
-- ============================================================
-- Qué insumos y en qué cantidad se necesitan para cada procedimiento

CREATE TABLE procedure_recipes (
    id SERIAL PRIMARY KEY,
    procedure_id INTEGER NOT NULL REFERENCES procedures(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity_per_test NUMERIC(12,6) NOT NULL,   -- Cantidad por cada examen
    unit_id INTEGER REFERENCES measurement_units(id),
    is_required BOOLEAN DEFAULT true,           -- Obligatorio vs opcional
    notes VARCHAR(300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_recipe_procedure_product UNIQUE (procedure_id, product_id),
    CONSTRAINT chk_recipe_quantity CHECK (quantity_per_test > 0)
);

CREATE INDEX idx_recipes_procedure ON procedure_recipes(procedure_id);
CREATE INDEX idx_recipes_product ON procedure_recipes(product_id);

-- ============================================================
-- TABLA: Costos indirectos y mano de obra
-- ============================================================
-- Configuración de costos que no son insumos directos

CREATE TABLE overhead_costs (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    cost_type cost_type NOT NULL,              -- Se deriva de category: mano_de_obra o indirecto
    category overhead_category NOT NULL DEFAULT 'administrativos',
    monthly_amount NUMERIC(14,2) NOT NULL,     -- Valor mensual
    description TEXT,

    -- Para mano de obra: salarios y prestaciones
    position VARCHAR(100),                      -- 'Bacteriólogo', 'Auxiliar'
    monthly_hours NUMERIC(6,1),                -- Horas laboradas al mes
    hourly_rate NUMERIC(10,2),                 -- Se calcula: monthly_amount / monthly_hours

    -- Para distribuir en procedimientos
    allocation_method VARCHAR(50) DEFAULT 'proportional',
    -- 'proportional' = proporcional al número de exámenes
    -- 'direct' = se asigna directamente a procedimientos específicos
    -- 'fixed' = se divide igual entre todos

    is_active BOOLEAN NOT NULL DEFAULT true,
    effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
    effective_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- TABLA: Asignación de costos indirectos a procedimientos
-- ============================================================

CREATE TABLE procedure_overhead_allocation (
    id SERIAL PRIMARY KEY,
    procedure_id INTEGER NOT NULL REFERENCES procedures(id),
    overhead_cost_id INTEGER NOT NULL REFERENCES overhead_costs(id),
    allocated_amount_per_test NUMERIC(14,6),    -- Monto asignado por examen
    allocation_percentage NUMERIC(5,2),         -- O porcentaje del costo total
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_procedure_overhead UNIQUE (procedure_id, overhead_cost_id)
);

-- ============================================================
-- TABLA: Contratos con EPS / aseguradoras
-- ============================================================

CREATE TABLE contracts (
    id SERIAL PRIMARY KEY,
    entity_name VARCHAR(200) NOT NULL,          -- Nombre de la EPS/entidad
    entity_nit VARCHAR(20),
    contract_number VARCHAR(100),
    start_date DATE NOT NULL,
    end_date DATE,
    status contract_status NOT NULL DEFAULT 'activo',
    contact_name VARCHAR(200),                  -- Contacto en la EPS
    contact_phone VARCHAR(50),
    contact_email VARCHAR(255),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_contracts_status ON contracts(status);
CREATE INDEX idx_contracts_entity ON contracts(entity_name);

-- ============================================================
-- TABLA: Tarifas pactadas por procedimiento por contrato
-- ============================================================

CREATE TABLE contract_procedure_rates (
    id SERIAL PRIMARY KEY,
    contract_id INTEGER NOT NULL REFERENCES contracts(id),
    procedure_id INTEGER NOT NULL REFERENCES procedures(id),
    agreed_rate NUMERIC(14,2) NOT NULL,         -- Tarifa pactada (lo que pagan)
    effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
    effective_to DATE,
    notes VARCHAR(300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_contract_procedure_rate UNIQUE (contract_id, procedure_id, effective_from),
    CONSTRAINT chk_rate_positive CHECK (agreed_rate > 0)
);

CREATE INDEX idx_contract_rates_contract ON contract_procedure_rates(contract_id);
CREATE INDEX idx_contract_rates_procedure ON contract_procedure_rates(procedure_id);

-- ============================================================
-- TABLA: Registro de procedimientos realizados
-- ============================================================
-- Cada examen que se procesa en el laboratorio

CREATE TABLE procedure_logs (
    id BIGSERIAL PRIMARY KEY,
    procedure_id INTEGER NOT NULL REFERENCES procedures(id),
    contract_id INTEGER REFERENCES contracts(id),
    patient_identifier VARCHAR(50),             -- Identificador anonimizado
    section_id INTEGER REFERENCES lab_sections(id),

    -- Fecha y hora
    performed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    performed_by UUID REFERENCES users(id),

    -- Costeo calculado
    direct_material_cost NUMERIC(14,4),         -- Suma de insumos consumidos
    labor_cost NUMERIC(14,4),                   -- Costo de mano de obra
    overhead_cost NUMERIC(14,4),                -- Costos indirectos
    total_cost NUMERIC(14,4),                   -- Costo total
    agreed_rate NUMERIC(14,2),                  -- Tarifa del contrato (lo que pagan)
    margin NUMERIC(14,4),                       -- agreed_rate - total_cost
    margin_percentage NUMERIC(7,4),             -- (margin / agreed_rate) * 100

    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ahora sí podemos agregar la FK de inventory_movements
ALTER TABLE inventory_movements
    ADD CONSTRAINT fk_movements_procedure_log
    FOREIGN KEY (procedure_log_id) REFERENCES procedure_logs(id);

CREATE INDEX idx_procedure_logs_procedure ON procedure_logs(procedure_id);
CREATE INDEX idx_procedure_logs_contract ON procedure_logs(contract_id);
CREATE INDEX idx_procedure_logs_date ON procedure_logs(performed_at);
CREATE INDEX idx_procedure_logs_section ON procedure_logs(section_id);

-- ============================================================
-- TABLA: Detalle de consumo por procedimiento realizado
-- ============================================================
-- Qué lote específico se usó para cada examen (trazabilidad completa)

CREATE TABLE procedure_consumption_detail (
    id BIGSERIAL PRIMARY KEY,
    procedure_log_id BIGINT NOT NULL REFERENCES procedure_logs(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    lot_id INTEGER NOT NULL REFERENCES lots(id),
    quantity_consumed NUMERIC(12,6) NOT NULL,
    unit_cost NUMERIC(14,4) NOT NULL,          -- Costo unitario del lote en ese momento
    total_cost NUMERIC(14,4) NOT NULL,          -- quantity_consumed * unit_cost
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_consumption_positive CHECK (quantity_consumed > 0)
);

CREATE INDEX idx_consumption_procedure ON procedure_consumption_detail(procedure_log_id);
CREATE INDEX idx_consumption_lot ON procedure_consumption_detail(lot_id);
CREATE INDEX idx_consumption_product ON procedure_consumption_detail(product_id);

-- ============================================================
-- TABLA: Alertas
-- ============================================================

CREATE TABLE alerts (
    id BIGSERIAL PRIMARY KEY,
    alert_type alert_type NOT NULL,
    severity alert_severity NOT NULL DEFAULT 'warning',
    status alert_status NOT NULL DEFAULT 'activa',

    -- Referencia al objeto que genera la alerta
    product_id INTEGER REFERENCES products(id),
    lot_id INTEGER REFERENCES lots(id),
    contract_id INTEGER REFERENCES contracts(id),

    title VARCHAR(300) NOT NULL,
    message TEXT NOT NULL,
    action_taken TEXT,                          -- Qué se hizo al respecto

    resolved_by UUID REFERENCES users(id),
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_alerts_status ON alerts(status);
CREATE INDEX idx_alerts_type ON alerts(alert_type);
CREATE INDEX idx_alerts_product ON alerts(product_id);
CREATE INDEX idx_alerts_severity ON alerts(severity);
CREATE INDEX idx_alerts_contract ON alerts(contract_id) WHERE contract_id IS NOT NULL;

-- ============================================================
-- TABLA: Inventarios físicos
-- ============================================================
-- Para conciliación: lo que dice el sistema vs lo que hay en la nevera

CREATE TABLE physical_inventories (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,                -- 'Conteo Bodega Principal 31/12/2026'
    warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
    performed_date DATE NOT NULL DEFAULT CURRENT_DATE,
    performed_by UUID REFERENCES users(id),
    status VARCHAR(20) NOT NULL DEFAULT 'en_proceso',   -- en_proceso, finalizado
    notes TEXT,
    closed_at TIMESTAMPTZ,
    closed_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_phys_inv_status CHECK (status IN ('en_proceso', 'finalizado'))
);
-- Un solo conteo en proceso por bodega
CREATE UNIQUE INDEX uq_phys_inv_abierto ON physical_inventories(warehouse_id) WHERE status = 'en_proceso';

CREATE TABLE physical_inventory_items (
    id BIGSERIAL PRIMARY KEY,
    physical_inventory_id INTEGER NOT NULL REFERENCES physical_inventories(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    lot_id INTEGER REFERENCES lots(id),

    system_quantity NUMERIC(12,4) NOT NULL,     -- Lo que dice el sistema al abrir el conteo
    counted_quantity NUMERIC(12,4),             -- Lo que contaron físicamente (NULL = sin contar)
    difference NUMERIC(12,4) GENERATED ALWAYS AS (counted_quantity - system_quantity) STORED,
    unit_cost NUMERIC(14,4),                    -- Costo unitario del lote al abrir el conteo

    adjustment_applied BOOLEAN DEFAULT false,
    adjusted_at TIMESTAMPTZ,
    adjusted_by UUID REFERENCES users(id),
    notes TEXT,                                 -- Justificación de la diferencia
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_phys_inv_items_inventory ON physical_inventory_items(physical_inventory_id);
CREATE UNIQUE INDEX uq_phys_inv_item_lot ON physical_inventory_items(physical_inventory_id, lot_id);

-- ============================================================
-- TABLA: Log de auditoría
-- ============================================================
-- Registro de TODAS las acciones del sistema para trazabilidad

CREATE TABLE audit_log (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID REFERENCES users(id),
    user_email VARCHAR(200),                   -- Copia del email (queda aunque el usuario cambie)
    action VARCHAR(100) NOT NULL,              -- 'create', 'update', 'approve', 'receive', 'login', 'export'…
    entity_type VARCHAR(50) NOT NULL,          -- 'product', 'lot', 'purchase_order', 'supplier', etc.
    entity_id VARCHAR(50),                     -- ID del registro afectado
    description TEXT NOT NULL,                 -- Descripción legible en español
    old_values JSONB,                          -- Valores anteriores (para updates)
    new_values JSONB,                          -- Valores nuevos
    ip_address INET,
    user_agent TEXT,
    -- Mapa de actividad (013): solo las interacciones entre personas o roles
    target_user_id UUID REFERENCES users(id),  -- a quién iba dirigida
    target_role user_role,                     -- o a qué rol (p. ej. un pedido a coordinación)
    section_id INTEGER REFERENCES lab_sections(id),
    event_type VARCHAR(30),                    -- solicitud, aprobacion, devolucion, recepcion, entrega, incidente, resolucion
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_flow ON audit_log (created_at, event_type) WHERE event_type IS NOT NULL;
CREATE INDEX idx_audit_user ON audit_log(user_id);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);
CREATE INDEX idx_audit_action ON audit_log(action);
CREATE INDEX idx_audit_date ON audit_log(created_at);
CREATE INDEX idx_audit_log_created ON audit_log(created_at DESC);
-- Búsqueda por texto en español sobre la descripción
CREATE INDEX idx_audit_log_description ON audit_log USING gin (to_tsvector('spanish', description));

-- ============================================================
-- TABLA: Catálogo de productos por proveedor
-- ============================================================
-- Precio en la unidad de medida del producto (igual que lots.unit_cost)

CREATE TABLE supplier_products (
    id SERIAL PRIMARY KEY,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    supplier_sku VARCHAR(50),                  -- Referencia del proveedor
    unit_price NUMERIC(14,2),                  -- Último precio conocido
    lead_time_days INTEGER,                    -- Días de entrega
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_supplier_product UNIQUE (supplier_id, product_id),
    CONSTRAINT chk_sp_price CHECK (unit_price IS NULL OR unit_price > 0),
    CONSTRAINT chk_sp_lead CHECK (lead_time_days IS NULL OR lead_time_days >= 0)
);
CREATE INDEX idx_supplier_products_product ON supplier_products(product_id);

-- ============================================================
-- TABLA: Pedidos de compra
-- ============================================================
-- borrador → pendiente_aprobacion → aprobado → (parcialmente_)recibido; cancelado en cualquier
-- estado abierto. Rechazar devuelve a borrador.

CREATE TYPE order_status AS ENUM (
    'borrador', 'pendiente_aprobacion', 'aprobado', 'parcialmente_recibido', 'recibido', 'cancelado'
);

CREATE TABLE purchase_orders (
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
    rejection_reason TEXT,                         -- Último motivo de rechazo
    cancelled_by UUID REFERENCES users(id),
    cancelled_at TIMESTAMPTZ,
    cancel_reason TEXT,
    expected_delivery DATE,
    received_at TIMESTAMPTZ,                       -- Última recepción
    generated BOOLEAN NOT NULL DEFAULT false,      -- Creado desde el pedido sugerido
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_po_tax_rate CHECK (tax_rate >= 0 AND tax_rate <= 100)
);
CREATE INDEX idx_po_supplier ON purchase_orders(supplier_id);
CREATE INDEX idx_po_status ON purchase_orders(status);
CREATE INDEX idx_po_created ON purchase_orders(created_at DESC);

CREATE TABLE purchase_order_items (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity NUMERIC(12,4) NOT NULL,               -- En la unidad de medida del producto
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
CREATE INDEX idx_poi_order ON purchase_order_items(order_id);

-- De qué ítem de pedido salió cada lote recibido
ALTER TABLE lots ADD COLUMN purchase_order_item_id INTEGER REFERENCES purchase_order_items(id);
CREATE INDEX idx_lots_po_item ON lots(purchase_order_item_id) WHERE purchase_order_item_id IS NOT NULL;

-- ============================================================
-- TABLA: Incidentes con proveedores
-- ============================================================

CREATE TABLE supplier_incidents (
    id SERIAL PRIMARY KEY,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    order_id INTEGER REFERENCES purchase_orders(id),
    lot_id INTEGER REFERENCES lots(id),
    incident_type VARCHAR(50) NOT NULL,
    severity VARCHAR(20) NOT NULL,
    description TEXT NOT NULL,
    evidence TEXT,                       -- 007: evidencia
    corrective_action TEXT,              -- 007: acción correctiva solicitada
    due_date DATE,                       -- 007: fecha límite de la acción
    responsible VARCHAR(150),            -- 007: responsable de la acción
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
CREATE INDEX idx_incidents_supplier ON supplier_incidents(supplier_id, created_at DESC);

-- ============================================================
-- TABLA: Configuración del sistema
-- ============================================================

CREATE TABLE system_config (
    key VARCHAR(100) PRIMARY KEY,
    value TEXT NOT NULL,
    description TEXT,
    updated_by UUID REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- FUNCIONES Y TRIGGERS
-- ============================================================

-- Función para actualizar updated_at automáticamente
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Aplicar trigger a todas las tablas con updated_at
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_suppliers_updated_at BEFORE UPDATE ON suppliers
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON products
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_lots_updated_at BEFORE UPDATE ON lots
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_procedures_updated_at BEFORE UPDATE ON procedures
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_recipes_updated_at BEFORE UPDATE ON procedure_recipes
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_overhead_updated_at BEFORE UPDATE ON overhead_costs
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_contracts_updated_at BEFORE UPDATE ON contracts
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_phys_inv_updated_at BEFORE UPDATE ON physical_inventories
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_supplier_products_updated BEFORE UPDATE ON supplier_products
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_purchase_orders_updated BEFORE UPDATE ON purchase_orders
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_supplier_incidents_updated BEFORE UPDATE ON supplier_incidents
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- Función: Descontar inventario con FEFO
-- ============================================================
-- Dado un producto y una cantidad, descuenta de los lotes
-- que vencen primero (First Expired, First Out)

CREATE OR REPLACE FUNCTION consume_product_fefo(
    p_product_id INTEGER,
    p_quantity NUMERIC,
    p_procedure_log_id BIGINT,
    p_user_id UUID,
    p_warehouse_id INTEGER DEFAULT NULL
)
RETURNS TABLE (
    lot_id INTEGER,
    lot_number VARCHAR,
    quantity_consumed NUMERIC,
    unit_cost NUMERIC,
    expiry_date DATE
) AS $$
DECLARE
    remaining NUMERIC := p_quantity;
    lot_record RECORD;
    consumed NUMERIC;
BEGIN
    FOR lot_record IN
        SELECT l.id, l.lot_number, l.current_quantity, l.unit_cost, l.expiry_date
        FROM lots l
        WHERE l.product_id = p_product_id
          AND l.status = 'disponible'                -- excluye 'vencido', 'agotado', etc.
          AND l.expiry_date >= CURRENT_DATE          -- y lotes vencidos por fecha aún no marcados
          AND l.current_quantity > 0
          AND (p_warehouse_id IS NULL OR l.warehouse_id = p_warehouse_id)
        ORDER BY l.expiry_date ASC, l.received_date ASC  -- FEFO
    LOOP
        EXIT WHEN remaining <= 0;

        consumed := LEAST(lot_record.current_quantity, remaining);

        -- Descontar del lote
        UPDATE lots SET
            current_quantity = current_quantity - consumed,
            status = CASE
                WHEN current_quantity - consumed <= 0 THEN 'agotado'::lot_status
                ELSE status
            END
        WHERE id = lot_record.id;

        -- Registrar movimiento
        INSERT INTO inventory_movements (lot_id, movement_type, quantity, unit_cost_at_movement,
                                         procedure_log_id, warehouse_id, created_by)
        VALUES (lot_record.id, 'salida', consumed, lot_record.unit_cost,
                p_procedure_log_id, p_warehouse_id, p_user_id);

        remaining := remaining - consumed;

        -- Retornar detalle
        lot_id := lot_record.id;
        lot_number := lot_record.lot_number;
        quantity_consumed := consumed;
        unit_cost := lot_record.unit_cost;
        expiry_date := lot_record.expiry_date;
        RETURN NEXT;
    END LOOP;

    IF remaining > 0 THEN
        RAISE EXCEPTION 'Stock insuficiente para producto %. Faltan % unidades.',
            p_product_id, remaining;
    END IF;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- Función: Calcular costo de un procedimiento
-- ============================================================

CREATE OR REPLACE FUNCTION calculate_procedure_cost(p_procedure_id INTEGER)
RETURNS TABLE (
    direct_cost NUMERIC,
    labor_cost NUMERIC,
    overhead_cost NUMERIC,
    total_cost NUMERIC
) AS $$
BEGIN
    -- Costo directo: suma de insumos según receta × costo promedio ponderado
    SELECT COALESCE(SUM(pr.quantity_per_test * ms.weighted_avg_cost), 0)
    INTO direct_cost
    FROM procedure_recipes pr
    JOIN mv_current_stock ms ON ms.product_id = pr.product_id
    WHERE pr.procedure_id = p_procedure_id;

    -- Costo de mano de obra
    SELECT COALESCE(SUM(poa.allocated_amount_per_test), 0)
    INTO labor_cost
    FROM procedure_overhead_allocation poa
    JOIN overhead_costs oc ON oc.id = poa.overhead_cost_id
    WHERE poa.procedure_id = p_procedure_id
      AND oc.cost_type = 'mano_de_obra'
      AND oc.is_active = true;

    -- Costos indirectos
    SELECT COALESCE(SUM(poa.allocated_amount_per_test), 0)
    INTO overhead_cost
    FROM procedure_overhead_allocation poa
    JOIN overhead_costs oc ON oc.id = poa.overhead_cost_id
    WHERE poa.procedure_id = p_procedure_id
      AND oc.cost_type IN ('directo', 'indirecto')
      AND oc.is_active = true;

    total_cost := direct_cost + labor_cost + overhead_cost;

    RETURN NEXT;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- Vista: Rentabilidad por contrato y procedimiento
-- ============================================================

CREATE VIEW vw_profitability AS
SELECT
    c.id AS contract_id,
    c.entity_name,
    p.id AS procedure_id,
    p.cups_code,
    p.name AS procedure_name,
    cpr.agreed_rate,
    pl.avg_total_cost,
    pl.total_performed,
    cpr.agreed_rate - pl.avg_total_cost AS avg_margin,
    CASE
        WHEN cpr.agreed_rate > 0
        THEN ((cpr.agreed_rate - pl.avg_total_cost) / cpr.agreed_rate) * 100
        ELSE 0
    END AS margin_percentage,
    (cpr.agreed_rate - pl.avg_total_cost) * pl.total_performed AS total_margin
FROM (
    -- Solo la tarifa VIGENTE de cada contrato+procedimiento (sin duplicados por historial)
    SELECT DISTINCT ON (contract_id, procedure_id) contract_id, procedure_id, agreed_rate
    FROM contract_procedure_rates
    WHERE effective_from <= CURRENT_DATE
      AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)
    ORDER BY contract_id, procedure_id, effective_from DESC
) cpr
JOIN contracts c ON c.id = cpr.contract_id
JOIN procedures p ON p.id = cpr.procedure_id
LEFT JOIN (
    SELECT
        procedure_id,
        contract_id,
        AVG(total_cost) AS avg_total_cost,
        COUNT(*) AS total_performed
    FROM procedure_logs
    WHERE total_cost IS NOT NULL
    GROUP BY procedure_id, contract_id
) pl ON pl.procedure_id = cpr.procedure_id AND pl.contract_id = cpr.contract_id
WHERE c.status = 'activo';

-- ============================================================
-- Vista: Productos próximos a vencer
-- ============================================================

CREATE VIEW vw_expiring_lots AS
SELECT
    p.id AS product_id,
    p.name AS product_name,
    p.internal_code,
    l.id AS lot_id,
    l.lot_number,
    l.expiry_date,
    l.current_quantity,
    l.unit_cost,
    l.current_quantity * l.unit_cost AS value_at_risk,
    l.expiry_date - CURRENT_DATE AS days_until_expiry,
    w.name AS warehouse_name,
    CASE
        WHEN l.expiry_date <= CURRENT_DATE THEN 'VENCIDO'
        WHEN l.expiry_date <= CURRENT_DATE + 30 THEN 'CRITICO'
        WHEN l.expiry_date <= CURRENT_DATE + 60 THEN 'ALERTA'
        WHEN l.expiry_date <= CURRENT_DATE + 90 THEN 'PRECAUCION'
        ELSE 'OK'
    END AS urgency
FROM lots l
JOIN products p ON p.id = l.product_id
LEFT JOIN warehouses w ON w.id = l.warehouse_id
WHERE l.status = 'disponible'
  AND l.current_quantity > 0
  AND l.expiry_date <= CURRENT_DATE + 90
ORDER BY l.expiry_date ASC;

-- ============================================================
-- Vista: Kardex por producto
-- ============================================================

CREATE VIEW vw_kardex AS
SELECT
    p.id AS product_id,
    p.name AS product_name,
    p.internal_code,
    l.lot_number,
    im.id AS movement_id,
    im.movement_type,
    im.quantity,
    im.unit_cost_at_movement,
    im.quantity * im.unit_cost_at_movement AS total_value,
    im.reference_document,
    im.reason,
    u.full_name AS performed_by,
    im.created_at AS movement_date,
    -- Migración 018
    w.name AS warehouse_name,
    s.business_name AS supplier_name,
    ls.name AS section_name,
    l.expiry_date AS lot_expiry_date
FROM inventory_movements im
JOIN lots l ON l.id = im.lot_id
JOIN products p ON p.id = l.product_id
LEFT JOIN users u ON u.id = im.created_by
LEFT JOIN warehouses w ON w.id = COALESCE(im.warehouse_id, l.warehouse_id)
LEFT JOIN suppliers s ON s.id = l.supplier_id
LEFT JOIN lab_sections ls ON ls.id = p.section_id
ORDER BY im.created_at DESC;

-- ============================================================
-- DATOS INICIALES
-- ============================================================

-- Secciones del laboratorio (tomadas de SKYLAB)
INSERT INTO lab_sections (name, code) VALUES
    ('Química Clínica', 'QUI'),
    ('Hematología', 'HEM'),
    ('Microbiología', 'MIC'),
    ('Inmunología', 'INM'),
    ('Uroanálisis', 'URO'),
    ('Parasitología', 'PAR'),
    ('Coagulación', 'COA'),
    ('Hormonas', 'HOR'),
    ('Marcadores Tumorales', 'MAR'),
    ('Gases Arteriales', 'GAS');

-- Unidades de medida
INSERT INTO measurement_units (name, abbreviation) VALUES
    ('mililitro', 'ml'),
    ('litro', 'L'),
    ('unidad', 'und'),
    ('gramo', 'g'),
    ('kilogramo', 'kg'),
    ('prueba', 'test'),
    ('kit', 'kit'),
    ('frasco', 'fco'),
    ('caja', 'caja'),
    ('sobre', 'sobre'),
    ('tira', 'tira'),
    ('cassette', 'cass');

-- Bodegas iniciales
INSERT INTO warehouses (name, location, temperature_controlled, temperature_min, temperature_max) VALUES
    ('Bodega Principal', 'Área de almacenamiento general', false, NULL, NULL),
    ('Nevera Principal', 'Laboratorio - Refrigeración 2-8°C', true, 2.0, 8.0),
    ('Congelador', 'Laboratorio - Congelación -20°C', true, -25.0, -15.0),
    ('Punto de Uso - Química', 'Mesón área Química', false, NULL, NULL),
    ('Punto de Uso - Hematología', 'Mesón área Hematología', false, NULL, NULL);

-- Configuración inicial
INSERT INTO system_config (key, value, description) VALUES
    ('lab_name', 'Rehabilitar Laboratorio Clínico S.A.S.', 'Nombre del laboratorio'),
    ('lab_nit', '', 'NIT del laboratorio'),
    ('lab_city', 'Popayán', 'Ciudad'),
    ('lab_department', 'Cauca', 'Departamento'),
    ('alert_expiry_days_critical', '30', 'Días para alerta crítica de vencimiento'),
    ('alert_expiry_days_warning', '60', 'Días para alerta de vencimiento'),
    ('alert_expiry_days_info', '90', 'Días para aviso de vencimiento'),
    ('currency', 'COP', 'Moneda'),
    ('timezone', 'America/Bogota', 'Zona horaria'),
    ('fefo_enabled', 'true', 'Usar FEFO para descuento de inventario');

-- Usuario administrador inicial (password: cambiar en producción)
INSERT INTO users (email, password_hash, full_name, role) VALUES
    ('admin@rehabilitarlab.com', crypt('admin_temp_2026', gen_salt('bf')), 'Administrador del Sistema', 'admin');

-- ============================================================
-- Refrescar vista materializada
-- ============================================================
REFRESH MATERIALIZED VIEW mv_current_stock;

-- ============================================================
-- COMENTARIOS DE DOCUMENTACIÓN
-- ============================================================

COMMENT ON TABLE products IS 'Catálogo maestro de reactivos, insumos y materiales del laboratorio';
COMMENT ON TABLE lots IS 'Lotes de producto con trazabilidad de precio, vencimiento y proveedor';
COMMENT ON TABLE inventory_movements IS 'Registro de cada entrada y salida de inventario - corazón de trazabilidad';
COMMENT ON TABLE procedures IS 'Catálogo de procedimientos/exámenes identificados por código CUPS';
COMMENT ON TABLE procedure_recipes IS 'Receta: qué insumos y cuánto se necesita por cada procedimiento';
COMMENT ON TABLE procedure_logs IS 'Registro de cada examen realizado con su costeo calculado';
COMMENT ON TABLE procedure_consumption_detail IS 'Detalle de qué lote específico se usó en cada examen';
COMMENT ON TABLE contracts IS 'Contratos con EPS y entidades que pagan por los exámenes';
COMMENT ON TABLE contract_procedure_rates IS 'Tarifa pactada por procedimiento en cada contrato';
COMMENT ON TABLE overhead_costs IS 'Costos indirectos y de mano de obra para distribuir en procedimientos';
COMMENT ON TABLE alerts IS 'Alertas de vencimiento, stock mínimo y otros controles automáticos';
COMMENT ON TABLE audit_log IS 'Log de auditoría para trazabilidad de acciones del sistema';
COMMENT ON FUNCTION consume_product_fefo IS 'Descuenta inventario usando FEFO (First Expired, First Out)';
COMMENT ON FUNCTION calculate_procedure_cost IS 'Calcula el costo estimado de un procedimiento según receta y costos vigentes';
COMMENT ON VIEW vw_profitability IS 'Rentabilidad por contrato y procedimiento: tarifa vs costo real';
COMMENT ON VIEW vw_expiring_lots IS 'Lotes próximos a vencer o ya vencidos con valor en riesgo';
COMMENT ON VIEW vw_kardex IS 'Kardex: historial de movimientos por producto y lote';


-- ============================================================
-- Flujo real del laboratorio (idéntico a migrations/006_lab_extensions.sql)
-- Bacteriólogo y Kardex, equipos, períodos, producción importada, estadística,
-- conciliación, traslados y pedido "enviado". Se ejecuta en modo autocommit
-- (psql -f sin -1): los ALTER TYPE ADD VALUE no pueden ir en la misma transacción.
-- ============================================================
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'bacteriologo';
ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'enviado' AFTER 'aprobado';
ALTER TYPE movement_type ADD VALUE IF NOT EXISTS 'traslado_salida';
ALTER TYPE movement_type ADD VALUE IF NOT EXISTS 'traslado_entrada';

BEGIN;

-- ------------------------------------------------------------
-- Secciones: responsable y secciones del laboratorio real
-- ------------------------------------------------------------
ALTER TABLE lab_sections ADD COLUMN IF NOT EXISTS responsible_user_id UUID REFERENCES users(id);
INSERT INTO lab_sections (name, code) VALUES
    ('Coproanálisis', 'COP'),
    ('Microscopía', 'MCS'),
    ('Pruebas Especiales', 'PES')
ON CONFLICT (name) DO NOTHING;

-- Controles y validaciones por mes (en la unidad del producto): se configura una vez en el
-- catálogo y lo usa la estadística para pedido
ALTER TABLE products ADD COLUMN IF NOT EXISTS monthly_controls NUMERIC(12,4) NOT NULL DEFAULT 0;

-- ------------------------------------------------------------
-- Equipos de laboratorio
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lab_equipment (
    id SERIAL PRIMARY KEY,
    section_id INTEGER NOT NULL REFERENCES lab_sections(id),
    name VARCHAR(200) NOT NULL,
    brand VARCHAR(100),
    model VARCHAR(100),
    serial_number VARCHAR(100),
    notes TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_equipment_section ON lab_equipment(section_id);
DROP TRIGGER IF EXISTS trg_equipment_updated_at ON lab_equipment;
CREATE TRIGGER trg_equipment_updated_at BEFORE UPDATE ON lab_equipment
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TABLE IF NOT EXISTS equipment_procedures (
    id SERIAL PRIMARY KEY,
    equipment_id INTEGER NOT NULL REFERENCES lab_equipment(id) ON DELETE CASCADE,
    procedure_id INTEGER NOT NULL REFERENCES procedures(id),
    is_primary BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_equip_proc UNIQUE (equipment_id, procedure_id)
);
CREATE INDEX IF NOT EXISTS idx_equip_proc_procedure ON equipment_procedures(procedure_id);

-- ------------------------------------------------------------
-- Bacteriólogos: secciones asignadas y Kardex personal
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bacteriologist_sections (
    id SERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    section_id INTEGER NOT NULL REFERENCES lab_sections(id),
    is_primary BOOLEAN NOT NULL DEFAULT true,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_bact_section UNIQUE (user_id, section_id)
);

-- El Kardex es el registro diario del bacteriólogo; NO mueve el inventario (eso lo hacen las
-- salidas FEFO). Se compara con el sistema en /kardex/reconciliation. Un registro errado no se
-- borra: se anula con motivo (historial).
CREATE TABLE IF NOT EXISTS kardex_entries (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    lot_id INTEGER REFERENCES lots(id),
    entry_date DATE NOT NULL,
    entry_type VARCHAR(20) NOT NULL CHECK (entry_type IN ('ingreso', 'salida', 'devolucion')),
    quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
    section_id INTEGER REFERENCES lab_sections(id),
    notes TEXT,
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    voided_at TIMESTAMPTZ,
    voided_by UUID REFERENCES users(id),
    void_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_kardex_user_date ON kardex_entries(user_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_kardex_product ON kardex_entries(product_id);

-- ------------------------------------------------------------
-- Incidentes: criterios reales de evaluación de proveedores
-- ------------------------------------------------------------
ALTER TABLE supplier_incidents DROP CONSTRAINT IF EXISTS chk_incident_type;
ALTER TABLE supplier_incidents ADD CONSTRAINT chk_incident_type CHECK (incident_type IN (
    'entrega_tardia', 'producto_danado', 'cantidad_incorrecta', 'producto_vencido',
    'oportunidad_entrega', 'cantidad_entrega', 'mantenimiento_preventivo', 'condiciones_transporte',
    'calidad_insumos', 'calidad_lote_produccion', 'asesoria_control_calidad', 'oportunidad_resultados',
    'facturacion', 'otro'
));

-- ------------------------------------------------------------
-- Pedidos: marcar como enviado al proveedor
-- ------------------------------------------------------------
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS sent_by UUID REFERENCES users(id);

-- ------------------------------------------------------------
-- Períodos contables (cierre mensual)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS accounting_periods (
    id SERIAL PRIMARY KEY,
    year INTEGER NOT NULL,
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    status VARCHAR(20) NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto', 'cerrado', 'reabierto')),
    closed_by UUID REFERENCES users(id),
    closed_at TIMESTAMPTZ,
    reopened_by UUID REFERENCES users(id),
    reopened_at TIMESTAMPTZ,
    reopen_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_period UNIQUE (year, month)
);

-- ------------------------------------------------------------
-- Producción importada del Cubo de Enterprise
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS production_imports (
    id SERIAL PRIMARY KEY,
    period_id INTEGER NOT NULL REFERENCES accounting_periods(id),
    import_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    file_name VARCHAR(200),
    total_records INTEGER NOT NULL DEFAULT 0,
    unmatched_records INTEGER NOT NULL DEFAULT 0,   -- CUPS sin procedimiento: pendiente de validar
    imported_by UUID REFERENCES users(id),
    notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_prod_imports_period ON production_imports(period_id);

CREATE TABLE IF NOT EXISTS production_records (
    id BIGSERIAL PRIMARY KEY,
    import_id INTEGER NOT NULL REFERENCES production_imports(id) ON DELETE CASCADE,
    procedure_id INTEGER REFERENCES procedures(id),   -- NULL = CUPS no encontrado
    cups_code VARCHAR(20),
    test_name VARCHAR(300),
    contract_id INTEGER REFERENCES contracts(id),     -- NULL = cliente no reconocido
    contract_name VARCHAR(200),
    site VARCHAR(100),                                -- Sede
    sample_status VARCHAR(100),
    section_id INTEGER REFERENCES lab_sections(id),
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    unit_price NUMERIC(14,2),
    performed_date DATE,
    order_number VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_prod_records_import ON production_records(import_id);
CREATE INDEX IF NOT EXISTS idx_prod_records_procedure ON production_records(procedure_id);
CREATE INDEX IF NOT EXISTS idx_prod_records_date ON production_records(performed_date);

-- ------------------------------------------------------------
-- Conciliación mensual: consumo esperado (producción × receta) vs salidas reales
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS monthly_reconciliations (
    id SERIAL PRIMARY KEY,
    period_id INTEGER NOT NULL REFERENCES accounting_periods(id),
    section_id INTEGER REFERENCES lab_sections(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    expected_consumption NUMERIC(12,4) NOT NULL DEFAULT 0,
    actual_consumption NUMERIC(12,4) NOT NULL DEFAULT 0,
    difference NUMERIC(12,4) NOT NULL DEFAULT 0,        -- real − esperado
    unit_cost NUMERIC(14,4),                            -- para valorizar la diferencia
    production_source VARCHAR(20),                      -- 'importada' | 'registrada'
    justification_category VARCHAR(30) CHECK (justification_category IN
        ('desperdicio', 'calibracion', 'control_calidad', 'repeticion', 'error_registro', 'otro')),
    justification TEXT,
    justified_by UUID REFERENCES users(id),
    justified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_recon_period_product UNIQUE (period_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_recon_period ON monthly_reconciliations(period_id);

-- ------------------------------------------------------------
-- Estadística para pedido (hoja PORTAFOLIO)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ordering_statistics (
    id SERIAL PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    section_name VARCHAR(100),
    months_data JSONB NOT NULL DEFAULT '{}'::jsonb,       -- {"2026-07": 320.0, ...} consumo esperado por mes
    sum_last_5_months NUMERIC(14,4),
    avg_last_3_months NUMERIC(14,4),
    additional_20_percent NUMERIC(14,4),
    controls_validations NUMERIC(14,4) NOT NULL DEFAULT 0,
    total_suggested NUMERIC(14,4),                       -- promedio + 20 % + controles
    yield_per_presentation NUMERIC(10,2),                -- products.units_per_presentation
    suggested_order_quantity NUMERIC(10,2),              -- presentaciones para un mes
    useful_stock NUMERIC(14,4),
    pending_in_orders NUMERIC(14,4),
    to_order NUMERIC(10,2),                              -- presentaciones a pedir
    status VARCHAR(30) NOT NULL DEFAULT 'calculado',     -- calculado | pendiente_validar
    order_notes TEXT,
    calculated_by UUID REFERENCES users(id),
    calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    calculated_for_period VARCHAR(7) NOT NULL,           -- "2026-12"
    CONSTRAINT uq_ordstats UNIQUE (calculated_for_period, product_id)
);
CREATE INDEX IF NOT EXISTS idx_ordstats_product ON ordering_statistics(product_id);

-- ------------------------------------------------------------
-- Traslados entre bodegas / secciones
-- ------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE transfer_status AS ENUM ('pendiente', 'confirmado', 'rechazado');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS section_transfers (
    id SERIAL PRIMARY KEY,
    lot_id INTEGER NOT NULL REFERENCES lots(id),
    destination_lot_id INTEGER REFERENCES lots(id),
    from_warehouse_id INTEGER REFERENCES warehouses(id),
    to_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
    from_section_id INTEGER REFERENCES lab_sections(id),
    to_section_id INTEGER REFERENCES lab_sections(id),
    quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
    status transfer_status NOT NULL DEFAULT 'pendiente',
    requested_by UUID REFERENCES users(id),
    confirmed_by UUID REFERENCES users(id),
    confirmed_at TIMESTAMPTZ,
    rejection_reason TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_transfers_lot ON section_transfers(lot_id);
CREATE INDEX IF NOT EXISTS idx_transfers_status ON section_transfers(status);

-- Un traslado parcial deja el mismo número de lote en dos bodegas: la unicidad pasa a ser
-- por producto + lote + bodega
ALTER TABLE lots DROP CONSTRAINT IF EXISTS uq_lot_product;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lot_product_warehouse
    ON lots (product_id, lot_number, warehouse_id) NULLS NOT DISTINCT;

COMMIT;

-- ============================================================
-- Migración 008: catálogo oficial de tipos de incidente de SKYLAB (PROV0000–PROV8012)
-- ============================================================
-- * incident_types: catálogo con código, categoría (Oportunidad / Calidad / Ninguno), sub criterio
--   y observaciones, igual que en skylab.colsanitas.com.
-- * supplier_incidents.incident_type_id: los incidentes nuevos usan el catálogo. La columna antigua
--   incident_type (VARCHAR) se conserva por compatibilidad y se llena con la categoría
--   ('oportunidad', 'calidad', 'ninguno').
-- * Los incidentes ya registrados se enlazan con el código equivalente cuando la correspondencia es
--   clara; los demás (producto dañado, otro…) quedan sin código.
-- Idempotente: se puede correr más de una vez.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS incident_types (
    id SERIAL PRIMARY KEY,
    code VARCHAR(10) NOT NULL UNIQUE,  -- PROV0000, PROV8000, etc.
    category VARCHAR(20) NOT NULL,     -- 'Oportunidad', 'Calidad', 'Ninguno'
    sub_criterion TEXT NOT NULL,       -- Sub Criterio de SKYLAB
    observations TEXT,                 -- Observaciones / descripción larga de SKYLAB
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_incident_types_category CHECK (category IN ('Oportunidad', 'Calidad', 'Ninguno'))
);
COMMENT ON TABLE incident_types IS 'Catálogo oficial de tipos de incidente de proveedor de SKYLAB (Colsanitas)';

INSERT INTO incident_types (code, category, sub_criterion, observations) VALUES
('PROV0000', 'Ninguno', 'No presenta incidentes', 'No presenta incidentes'),
('PROV8000', 'Oportunidad', 'Oportunidad en la entrega del pedido solicitado', 'Entrega en fechas posteriores a las acordadas del pedido solicitado por parte de los proveedores.'),
('PROV8001', 'Oportunidad', 'Cumplimiento de la cantidad solicitada en el pedido', 'Entrega incompleta de los productos solicitados en el pedido (cantidad solicitada vs cantidad entregada).'),
('PROV8001B', 'Oportunidad', 'Suministros vencidos', 'Entrega de suministros que presenta fecha de vencimiento no adecuada para el uso del producto.'),
('PROV8002', 'Calidad', 'Condiciones adecuadas de transporte', 'Transporte de suministros por parte del proveedor en condiciones inadecuadas para su conservación.'),
('PROV8003', 'Calidad', 'Calidad del suministro durante la ejecución del proceso', 'Suministros que presentan fallas o problemas durante la ejecución del proceso.'),
('PROV8004', 'Oportunidad', 'Oportunidad en la realización de mantenimiento correctivo a equipos en comodato', 'Realización del mantenimiento correctivo a los equipos en comodato en fechas posteriores a las solicitadas.'),
('PROV8005', 'Oportunidad', 'Oportunidad en la realización de mantenimiento preventivo a equipos en comodato', 'Realización del mantenimiento preventivo a los equipos en comodato en fechas posteriores a las programadas.'),
('PROV8006', 'Oportunidad', 'Oportunidad en la realización de la asesoría de mantenimiento a equipos en comodato', 'Realización de la asesoría de mantenimiento solicitada a los proveedores en fechas posteriores a las acordadas.'),
('PROV8007', 'Calidad', 'Entrega del control de calidad del mismo lote de producción', 'Cambio frecuente del lote de producción de los controles de calidad suministrados por el proveedor.'),
('PROV8008', 'Oportunidad', 'Oportunidad en la entrega del reactivo o protección del servicio', 'Entrega del reactivo o protección del servicio en fechas posteriores a las acordadas.'),
('PROV8009', 'Oportunidad', 'Asesoría de control de calidad solicitada a los proveedores', 'Realización de la asesoría de control de calidad solicitada a los proveedores en fechas posteriores a las acordadas.'),
('PROV8010', 'Oportunidad', 'Oportunidad en la entrega de resultados de control de calidad externo', 'Entrega de los resultados de control de calidad externo en fechas posteriores a las establecidas.'),
('PROV8011', 'Oportunidad', 'Oportunidad en la entrega de las facturas por parte del proveedor', 'Entrega de la factura por parte del proveedor con información errónea o que presenta inconsistencias.'),
('PROV8012', 'Calidad', 'Diligenciamiento adecuado de las facturas entregadas por el proveedor', 'Factura entregada por el proveedor con información errónea o inconsistente.')
ON CONFLICT (code) DO NOTHING;

ALTER TABLE supplier_incidents ADD COLUMN IF NOT EXISTS incident_type_id INTEGER REFERENCES incident_types(id);
CREATE INDEX IF NOT EXISTS idx_incidents_type ON supplier_incidents(incident_type_id);
COMMENT ON COLUMN supplier_incidents.incident_type_id IS 'Tipo SKYLAB (incident_types). La columna incident_type queda por compatibilidad';

-- La columna antigua ahora también admite la categoría del catálogo
ALTER TABLE supplier_incidents DROP CONSTRAINT IF EXISTS chk_incident_type;
ALTER TABLE supplier_incidents ADD CONSTRAINT chk_incident_type CHECK (incident_type IN (
    'entrega_tardia', 'producto_danado', 'cantidad_incorrecta', 'producto_vencido',
    'oportunidad_entrega', 'cantidad_entrega', 'mantenimiento_preventivo', 'condiciones_transporte',
    'calidad_insumos', 'calidad_lote_produccion', 'asesoria_control_calidad', 'oportunidad_resultados',
    'facturacion', 'otro',
    'oportunidad', 'calidad', 'ninguno'
));

-- Incidentes existentes: enlazar con el código SKYLAB equivalente (solo correspondencias claras)
UPDATE supplier_incidents si SET incident_type_id = it.id
FROM incident_types it, (VALUES
    ('entrega_tardia', 'PROV8000'), ('oportunidad_entrega', 'PROV8000'),
    ('cantidad_incorrecta', 'PROV8001'), ('cantidad_entrega', 'PROV8001'),
    ('producto_vencido', 'PROV8001B'),
    ('condiciones_transporte', 'PROV8002'),
    ('calidad_insumos', 'PROV8003'),
    ('mantenimiento_preventivo', 'PROV8005'),
    ('calidad_lote_produccion', 'PROV8007'),
    ('asesoria_control_calidad', 'PROV8009'),
    ('oportunidad_resultados', 'PROV8010'),
    ('facturacion', 'PROV8012')
) AS m(old_type, code)
WHERE si.incident_type = m.old_type AND it.code = m.code AND si.incident_type_id IS NULL;

COMMIT;


-- ============================================================================
-- Migración 009 (fusionada): importación de estadísticas de Enterprise
-- ============================================================================
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'estadistica';

BEGIN;

-- Áreas de Enterprise: el texto exacto del informe ("QUIM QUIMICA") enlaza con la sección
ALTER TABLE lab_sections ADD COLUMN IF NOT EXISTS enterprise_name VARCHAR(200);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lab_sections_enterprise_name
    ON lab_sections (UPPER(enterprise_name)) WHERE enterprise_name IS NOT NULL;

-- Procedimientos creados solos al importar un CUPS desconocido: quedan por revisar
ALTER TABLE procedures ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT FALSE;

-- Importaciones: origen y resumen del informe de Enterprise
ALTER TABLE production_imports
    ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'cubo',
    ADD COLUMN IF NOT EXISTS enterprise_format VARCHAR(20),
    ADD COLUMN IF NOT EXISTS enterprise_user VARCHAR(100),
    ADD COLUMN IF NOT EXISTS start_date DATE,
    ADD COLUMN IF NOT EXISTS end_date DATE,
    ADD COLUMN IF NOT EXISTS total_tests INTEGER,
    ADD COLUMN IF NOT EXISTS total_orders INTEGER,
    ADD COLUMN IF NOT EXISTS total_patient_price NUMERIC(15, 2),
    ADD COLUMN IF NOT EXISTS sheets JSONB;

DO $$ BEGIN
    ALTER TABLE production_imports ADD CONSTRAINT ck_production_imports_source
        CHECK (source IN ('cubo', 'enterprise'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE production_imports ADD CONSTRAINT ck_production_imports_enterprise_format
        CHECK (enterprise_format IS NULL OR enterprise_format IN ('POR_AREA', 'POR_LABORATORIO', 'PLANO'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Registros: órdenes y "precio paciente" de Enterprise (lo que pagaron los pacientes
-- directamente; NO es la tarifa del contrato, por eso no va en unit_price)
ALTER TABLE production_records
    ADD COLUMN IF NOT EXISTS orders INTEGER,
    ADD COLUMN IF NOT EXISTS patient_price NUMERIC(15, 2);

-- Las 18 áreas de Enterprise. Se enlazan con la sección existente por código o nombre;
-- si no hay ninguna, se crea. Áreas que aparezcan después (p. ej. "mic MYCOBACTERIAS")
-- las crea la importación.
DO $$
DECLARE
    a RECORD;
    sid INTEGER;
BEGIN
    FOR a IN SELECT * FROM (VALUES
        ('QUIM QUIMICA',                        'QUI', 'Química Clínica'),
        ('HEMATO HEMATOLOGIA',                  'HEM', 'Hematología'),
        ('COAG COAGULACION',                    'COA', 'Coagulación'),
        ('MICROS MICROSCOPIA',                  'MCS', 'Microscopía'),
        ('MICRO MICROBIOLOGIA',                 'MIC', 'Microbiología'),
        ('INMUNO INMUNOLOGIA',                  'INM', 'Inmunología'),
        ('COPRO COPROANALISIS',                 'COP', 'Coproanálisis'),
        ('URO UROANALISIS',                     'URO', 'Uroanálisis'),
        ('GAS GASES',                           'GAS', 'Gases Arteriales'),
        ('TUMORAL MARCADORES TUMORALES',        'MAR', 'Marcadores Tumorales'),
        ('Q URI QUIMICA ORINAS',                'QOR', 'Química de Orinas'),
        ('PBA ESP PRUEBAS ESPECIALES',          'PES', 'Pruebas Especiales'),
        ('P RAP PRUEBAS RAPIDAS',               'PRA', 'Pruebas Rápidas'),
        ('BK BACILOSCOPIAS',                    'BK',  'Baciloscopias'),
        ('BIOQ BIOQUIMICA',                     'BIO', 'Bioquímica'),
        ('HELICO HELICOBACTER PILORY ANTIGENO', 'HEL', 'Helicobacter Pylori'),
        ('PAPILOMA VIRUS DEL PAPILOMA',         'VPH', 'Virus del Papiloma'),
        ('QUIMIRE QUIMICA REMISION',            'QRE', 'Química Remisión')
    ) AS t(enterprise_name, code, name) LOOP
        IF EXISTS (SELECT 1 FROM lab_sections WHERE UPPER(enterprise_name) = UPPER(a.enterprise_name)) THEN
            CONTINUE;
        END IF;
        SELECT id INTO sid FROM lab_sections
         WHERE enterprise_name IS NULL AND (code = a.code OR LOWER(name) = LOWER(a.name))
         ORDER BY (code = a.code) DESC LIMIT 1;
        IF sid IS NOT NULL THEN
            UPDATE lab_sections SET enterprise_name = a.enterprise_name WHERE id = sid;
        ELSE
            INSERT INTO lab_sections (name, code, enterprise_name)
            VALUES (a.name,
                    CASE WHEN EXISTS (SELECT 1 FROM lab_sections WHERE code = a.code) THEN NULL ELSE a.code END,
                    a.enterprise_name);
        END IF;
    END LOOP;
END $$;

COMMIT;


-- ============================================================================
-- Migración 010 (fusionada): anulación de importaciones y controles por examen
-- ============================================================================
BEGIN;

ALTER TABLE production_imports
    ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS voided_by UUID REFERENCES users(id),
    ADD COLUMN IF NOT EXISTS void_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_production_imports_period_vigentes
    ON production_imports (period_id) WHERE voided_at IS NULL;

ALTER TABLE procedures ADD COLUMN IF NOT EXISTS monthly_controls INTEGER NOT NULL DEFAULT 0;
DO $$ BEGIN
    ALTER TABLE procedures ADD CONSTRAINT ck_procedures_monthly_controls CHECK (monthly_controls >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Reactivo principal del examen para el plan de compras. NULL = el insumo obligatorio de la
-- receta que más pesa en el costo por prueba (criterio automático)
ALTER TABLE procedures ADD COLUMN IF NOT EXISTS main_product_id INTEGER REFERENCES products(id);

COMMIT;

-- ============================================================================
-- 014: Bodega — solicitudes de reactivos (bacteriólogo → bodega) y temperaturas de neveras
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS reagent_requests (
    id SERIAL PRIMARY KEY,
    requested_by UUID NOT NULL REFERENCES users(id),
    section_id INTEGER REFERENCES lab_sections(id),
    status VARCHAR(20) NOT NULL DEFAULT 'pendiente'
        CHECK (status IN ('pendiente', 'entregada', 'rechazada', 'cancelada')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_by UUID REFERENCES users(id),
    resolved_at TIMESTAMPTZ,
    resolution_notes TEXT,
    CONSTRAINT chk_request_resolved CHECK ((status = 'pendiente') = (resolved_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_reagent_requests_pendientes ON reagent_requests(created_at) WHERE status = 'pendiente';
CREATE INDEX IF NOT EXISTS idx_reagent_requests_user ON reagent_requests(requested_by, created_at DESC);

CREATE TABLE IF NOT EXISTS reagent_request_items (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES reagent_requests(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
    delivered_quantity NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (delivered_quantity >= 0),
    CONSTRAINT uq_request_item_product UNIQUE (request_id, product_id)
);

CREATE TABLE IF NOT EXISTS reagent_request_deliveries (
    id SERIAL PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES reagent_request_items(id) ON DELETE CASCADE,
    lot_id INTEGER NOT NULL REFERENCES lots(id),
    quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
    movement_id BIGINT REFERENCES inventory_movements(id),
    kardex_entry_id BIGINT REFERENCES kardex_entries(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_request_deliveries_item ON reagent_request_deliveries(item_id);

CREATE TABLE IF NOT EXISTS storage_temperature_logs (
    id BIGSERIAL PRIMARY KEY,
    warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
    reading_date DATE NOT NULL,
    shift VARCHAR(2) NOT NULL CHECK (shift IN ('am', 'pm')),   -- am = 7:00 a. m., pm = 2:00 p. m.
    temperature NUMERIC(5,2) NOT NULL CHECK (temperature BETWEEN -90 AND 60),
    min_allowed NUMERIC(5,2),                                   -- rango de la bodega al registrar
    max_allowed NUMERIC(5,2),
    out_of_range BOOLEAN NOT NULL DEFAULT false,
    action_taken TEXT,                                          -- obligatoria si está fuera de rango
    recorded_by UUID NOT NULL REFERENCES users(id),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    corrected_by UUID REFERENCES users(id),
    corrected_at TIMESTAMPTZ,
    correction_reason TEXT,
    CONSTRAINT uq_temperature_reading UNIQUE (warehouse_id, reading_date, shift),
    CONSTRAINT chk_temperature_action CHECK (NOT out_of_range OR coalesce(trim(action_taken), '') <> '')
);
CREATE INDEX IF NOT EXISTS idx_temperature_logs_date ON storage_temperature_logs(reading_date);

COMMIT;

-- =============================================================================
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

