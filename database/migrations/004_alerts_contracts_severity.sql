-- Migración 004: alertas de contratos y severidad "alta" (Fase 4).
--   psql -U vitalab -d vitalab_db -f database/migrations/004_alerts_contracts_severity.sql
-- Sin BEGIN/COMMIT: ALTER TYPE ... ADD VALUE no se puede usar en la misma transacción que lo crea.
-- Reversión: PostgreSQL no permite quitar valores de un ENUM; para revertir hay que
-- recrear los tipos. La columna sí: ALTER TABLE alerts DROP COLUMN contract_id;

ALTER TYPE alert_type ADD VALUE IF NOT EXISTS 'vencimiento_contrato';
ALTER TYPE alert_severity ADD VALUE IF NOT EXISTS 'high' BEFORE 'critical';

ALTER TABLE alerts ADD COLUMN IF NOT EXISTS contract_id INTEGER REFERENCES contracts(id);
CREATE INDEX IF NOT EXISTS idx_alerts_contract ON alerts(contract_id) WHERE contract_id IS NOT NULL;
