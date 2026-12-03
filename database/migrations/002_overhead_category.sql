-- Migración 002: categoría de costos indirectos (Fase 2 — Costeo).
--   psql -U vitalab -d vitalab_db -f database/migrations/002_overhead_category.sql
-- Reversible:
--   ALTER TABLE overhead_costs DROP COLUMN category; DROP TYPE overhead_category;

BEGIN;

CREATE TYPE overhead_category AS ENUM (
    'mano_de_obra',
    'servicios_publicos',
    'depreciacion_equipos',
    'mantenimiento',
    'administrativos'
);

ALTER TABLE overhead_costs
    ADD COLUMN category overhead_category NOT NULL DEFAULT 'administrativos';

-- Filas existentes de mano de obra conservan su categoría
UPDATE overhead_costs SET category = 'mano_de_obra' WHERE cost_type = 'mano_de_obra';

COMMIT;
