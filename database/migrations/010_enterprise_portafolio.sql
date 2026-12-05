-- =============================================================================
-- 010 — Enterprise, fases 2 a 4: anulación de importaciones y controles por examen
--
-- * production_imports.voided_*: una importación se ANULA (no se borra): queda en el
--   historial con motivo, fecha y usuario, y deja de contar en producción, estadística,
--   PORTAFOLIO, plan de compras y conciliación. Reemplazar un mes anula la anterior.
-- * procedures.monthly_controls: controles, calibraciones y validaciones por mes del
--   EXAMEN (en pruebas), para el PORTAFOLIO y el plan de compras por examen. Los
--   controles del REACTIVO siguen en products.monthly_controls (estadística por reactivo).
--
-- * procedures.main_product_id: reactivo principal elegido para el plan de compras.
--
-- Aplicar como vitalab:
--   psql -U vitalab -d vitalab_db -f database/migrations/010_enterprise_portafolio.sql
-- =============================================================================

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
