-- ============================================================
-- Migración 006: flujo real del laboratorio
-- ============================================================
--   psql -U vitalab -d vitalab_db -f database/migrations/006_lab_extensions.sql
--
-- Agrega: rol bacteriólogo y su Kardex personal, equipos por sección, períodos contables
-- (cierre mensual), producción importada del Cubo de Enterprise, estadística para pedido,
-- conciliación mensual (esperado vs real), traslados entre bodegas/secciones y el estado
-- 'enviado' de los pedidos.
--
-- Adaptada al esquema existente (la 005 ya creó proveedores, pedidos e incidentes):
--   * purchase_orders/items, supplier_incidents ya existen: solo se amplían.
--   * El código del proveedor ya es suppliers.code (no se crea supplier_code).
--   * El rendimiento del reactivo es products.units_per_presentation (catálogo maestro).
--
-- Los ALTER TYPE ... ADD VALUE van fuera de la transacción: el valor nuevo no se puede usar
-- dentro de la misma transacción que lo crea.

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
