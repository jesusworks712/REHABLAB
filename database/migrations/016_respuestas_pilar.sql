-- =============================================================================
-- 016 — Respuestas de la Dra. Pilar (diciembre de 2026)
--   * Exámenes que NO se procesan en el laboratorio (sección o CUPS) → fuera del pedido
--   * Parámetros del cálculo del pedido (meses base, margen, días de cobertura)
--   * Conteo mensual de lo que tiene cada bacteriólogo (conteo físico por persona)
--   * Pedido mensual por sección (formato de pedido que hace el bacteriólogo)
--   * Reactivovigilancia (eventos con reactivos e insumos; informe a Secretaría e INVIMA)
-- Idempotente: se puede correr dos veces.
-- =============================================================================

-- ---------------------------------------------------------------- Exámenes no procesados
ALTER TABLE lab_sections ADD COLUMN IF NOT EXISTS processed_in_lab BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE procedures   ADD COLUMN IF NOT EXISTS processed_in_lab BOOLEAN NOT NULL DEFAULT TRUE;
COMMENT ON COLUMN lab_sections.processed_in_lab IS 'FALSE = el área no se procesa en el laboratorio (se remite): sus exámenes no cuentan en pedidos ni conciliación';
COMMENT ON COLUMN procedures.processed_in_lab IS 'FALSE = el examen se remite: no cuenta en pedidos ni conciliación';

-- Áreas que la Dra. Pilar indicó que no se realizan en el laboratorio
INSERT INTO lab_sections (name, code, enterprise_name, processed_in_lab)
SELECT 'Mycobacterias', 'MYC', 'mic MYCOBACTERIAS', FALSE
WHERE NOT EXISTS (SELECT 1 FROM lab_sections WHERE UPPER(enterprise_name) = 'MIC MYCOBACTERIAS' OR code = 'MYC');
UPDATE lab_sections SET processed_in_lab = FALSE
 WHERE UPPER(enterprise_name) IN ('PAPILOMA VIRUS DEL PAPILOMA', 'QUIMIRE QUIMICA REMISION', 'MIC MYCOBACTERIAS');
UPDATE procedures p SET processed_in_lab = FALSE
  FROM lab_sections s WHERE s.id = p.section_id AND NOT s.processed_in_lab AND p.processed_in_lab;

-- ---------------------------------------------------------------- Parámetros del pedido
INSERT INTO system_config (key, value, description) VALUES
    ('pedido_meses_base', '12', 'Meses de producción que se promedian para el pedido (Dra. Pilar: 1 año)'),
    ('pedido_margen_seguridad', '20', 'Porcentaje de seguridad sobre el promedio (autorizado por gerencia)'),
    ('pedido_dias_cobertura', '37', 'Días que debe alcanzar el pedido (1 mes y 1 semana)'),
    ('cups_no_procesados', '906834,9071061,908890', 'CUPS que se remiten: no cuentan en el pedido (separados por coma)'),
    ('reactivovigilancia_responsable', '', 'Usuario responsable de reactivovigilancia (gestiona y reporta los eventos)')
ON CONFLICT (key) DO NOTHING;
UPDATE procedures SET processed_in_lab = FALSE WHERE cups_code IN ('906834', '9071061', '908890');

-- ---------------------------------------------------------------- Bodegas que no existen
-- La Dra. Pilar confirmó 1 bodega y 3 neveras: se desactivan los lugares sembrados que no existen,
-- solo si no tienen existencias.
UPDATE warehouses w SET is_active = FALSE
 WHERE w.name IN ('Congelador', 'Punto de Uso - Química', 'Punto de Uso - Hematología') AND w.is_active
   AND NOT EXISTS (SELECT 1 FROM lots l WHERE l.warehouse_id = w.id AND l.current_quantity > 0);

-- ---------------------------------------------------------------- Conteo por bacteriólogo
ALTER TABLE physical_inventories ALTER COLUMN warehouse_id DROP NOT NULL;
ALTER TABLE physical_inventories ADD COLUMN IF NOT EXISTS holder_user_id UUID REFERENCES users(id);
DO $$ BEGIN
    ALTER TABLE physical_inventories ADD CONSTRAINT chk_phys_inv_target
        CHECK ((warehouse_id IS NULL) <> (holder_user_id IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_phys_inv_abierto_persona
    ON physical_inventories(holder_user_id) WHERE status = 'en_proceso' AND holder_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_phys_inv_item_producto
    ON physical_inventory_items(physical_inventory_id, product_id) WHERE lot_id IS NULL;
ALTER TABLE physical_inventory_items ADD COLUMN IF NOT EXISTS kardex_entry_id BIGINT REFERENCES kardex_entries(id);

-- ---------------------------------------------------------------- Pedido mensual por sección
CREATE TABLE IF NOT EXISTS section_orders (
    id SERIAL PRIMARY KEY,
    number VARCHAR(20) NOT NULL UNIQUE,              -- PS-2026-0001
    period VARCHAR(7) NOT NULL,                      -- mes para el que se pide (AAAA-MM)
    section_id INTEGER NOT NULL REFERENCES lab_sections(id),
    status VARCHAR(20) NOT NULL DEFAULT 'borrador',
    notes TEXT,
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    submitted_at TIMESTAMPTZ,
    submitted_by UUID REFERENCES users(id),
    reviewed_at TIMESTAMPTZ,
    reviewed_by UUID REFERENCES users(id),
    review_notes TEXT,
    consolidated_at TIMESTAMPTZ,
    consolidated_by UUID REFERENCES users(id),
    cancel_reason TEXT,
    CONSTRAINT chk_section_order_status CHECK (status IN ('borrador', 'enviado', 'revisado', 'consolidado', 'cancelado')),
    CONSTRAINT chk_section_order_period CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
-- Un pedido vigente por sección y mes
CREATE UNIQUE INDEX IF NOT EXISTS uq_section_order_vigente ON section_orders(section_id, period) WHERE status <> 'cancelado';

CREATE TABLE IF NOT EXISTS section_order_items (
    id BIGSERIAL PRIMARY KEY,
    section_order_id INTEGER NOT NULL REFERENCES section_orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    suggested_quantity NUMERIC(12,2),                -- presentaciones según la estadística
    requested_quantity NUMERIC(12,2) NOT NULL CHECK (requested_quantity >= 0),  -- presentaciones que pide la sección
    approved_quantity NUMERIC(12,2) CHECK (approved_quantity >= 0),            -- lo que deja la coordinadora
    notes TEXT,
    UNIQUE (section_order_id, product_id)
);

-- ---------------------------------------------------------------- Reactivovigilancia
CREATE TABLE IF NOT EXISTS reagent_vigilance_events (
    id SERIAL PRIMARY KEY,
    code VARCHAR(20) NOT NULL UNIQUE,                -- RV-2026-001
    event_date DATE NOT NULL,
    detected_by UUID REFERENCES users(id),
    product_id INTEGER REFERENCES products(id),
    product_name VARCHAR(300) NOT NULL,              -- copia del nombre (o texto si no está en el catálogo)
    lot_id INTEGER REFERENCES lots(id),
    lot_number VARCHAR(100),
    expiry_date DATE,
    invima_registry VARCHAR(100),
    brand VARCHAR(150),
    supplier_id INTEGER REFERENCES suppliers(id),
    section_id INTEGER REFERENCES lab_sections(id),
    event_kind VARCHAR(20) NOT NULL,
    severity VARCHAR(10) NOT NULL,
    description TEXT NOT NULL,
    affected_results BOOLEAN NOT NULL DEFAULT FALSE, -- ¿afectó resultados entregados? (sin datos de pacientes)
    actions_taken TEXT,
    analysis TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'abierto',
    reported_invima_at DATE,
    invima_reference VARCHAR(100),
    reported_secretaria_at DATE,
    secretaria_reference VARCHAR(100),
    closed_at TIMESTAMPTZ,
    closed_by UUID REFERENCES users(id),
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_rv_kind CHECK (event_kind IN ('incidente', 'evento_adverso', 'falla_calidad')),
    CONSTRAINT chk_rv_severity CHECK (severity IN ('no_serio', 'serio')),
    CONSTRAINT chk_rv_status CHECK (status IN ('abierto', 'en_analisis', 'reportado', 'cerrado'))
);
CREATE INDEX IF NOT EXISTS idx_rv_event_date ON reagent_vigilance_events(event_date);
