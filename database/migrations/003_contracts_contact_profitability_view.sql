-- Migración 003: contacto en contratos y vw_profitability sin duplicados (Fase 3).
--   psql -U vitalab -d vitalab_db -f database/migrations/003_contracts_contact_profitability_view.sql
-- Reversible: DROP de las 3 columnas y recrear la vista con la versión anterior (schema.sql v1.0.0).

BEGIN;

ALTER TABLE contracts
    ADD COLUMN contact_name VARCHAR(200),
    ADD COLUMN contact_phone VARCHAR(50),
    ADD COLUMN contact_email VARCHAR(255);

CREATE OR REPLACE VIEW vw_profitability AS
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

COMMIT;
