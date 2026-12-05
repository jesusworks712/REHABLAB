-- =============================================================================
-- 014 — Bodega: solicitudes de reactivos y registro de temperaturas
--
-- Entrevista con Jair Daza (bodega, dic. 2026):
-- - Hoy los bacteriólogos sacan los reactivos de las neveras sin avisar; Jair pide que el
--   sistema le avise para entregarlos él (por caja completa, cada sección la suya). Se gastan
--   lo que piden: no hay devoluciones.
--   reagent_requests: el bacteriólogo solicita (pendiente) → Jair entrega (entregada) o la
--   rechaza con motivo; el que solicitó puede cancelarla mientras esté pendiente.
--   Cada entrega sale de un lote concreto (sugerido por FEFO): queda una salida de inventario y
--   un INGRESO en el Kardex del bacteriólogo (reagent_request_deliveries enlaza ambos).
-- - Las neveras se controlan todos los días a las 7 a. m. y a las 2 p. m. (termómetro digital).
--   storage_temperature_logs: una lectura por bodega, día y turno; fuera del rango de la bodega
--   (warehouses.temperature_min/max) exige la acción tomada.
-- =============================================================================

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
