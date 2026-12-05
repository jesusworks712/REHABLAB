-- =============================================================================
-- 011 — Enterprise: hoja plana (ÁREA | CUPS | EXAMEN | CANTIDAD PRUEBAS)
--
-- El importador acepta también la hoja plana que antes se armaba a mano. No trae
-- fechas (el mes lo indica quien la sube), ni órdenes ni precio paciente: esos
-- campos quedan en NULL ("no informado"), nunca en cero.
--
-- Aplicar como vitalab:
--   psql -U vitalab -d vitalab_db -f database/migrations/011_enterprise_hoja_plana.sql
-- =============================================================================

BEGIN;

ALTER TABLE production_imports DROP CONSTRAINT IF EXISTS ck_production_imports_enterprise_format;
ALTER TABLE production_imports ADD CONSTRAINT ck_production_imports_enterprise_format
    CHECK (enterprise_format IS NULL OR enterprise_format IN ('POR_AREA', 'POR_LABORATORIO', 'PLANO'));

COMMIT;
