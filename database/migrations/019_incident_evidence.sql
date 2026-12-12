-- Migración 019: Fotos de evidencia para incidentes de proveedores
-- Permite adjuntar imágenes (JPG, PNG, WEBP) a un incidente.
-- Patrón idéntico a purchase_invoices: archivo en BYTEA para backups.

BEGIN;

CREATE TABLE IF NOT EXISTS incident_evidence (
    id              SERIAL PRIMARY KEY,
    incident_id     INTEGER NOT NULL REFERENCES supplier_incidents(id) ON DELETE CASCADE,
    file_name       VARCHAR(255) NOT NULL,
    content_type    VARCHAR(50) NOT NULL,
    size_bytes      INTEGER NOT NULL,
    content         BYTEA NOT NULL,
    caption         TEXT,
    uploaded_by     UUID NOT NULL REFERENCES users(id),
    uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_incident_evidence_incident ON incident_evidence(incident_id);

COMMIT;
