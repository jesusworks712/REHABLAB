-- Migración 027: Registrar cuándo y desde qué conteo se sincronizó el Kardex de bodega
ALTER TABLE warehouse_kardex_drafts
    ADD COLUMN IF NOT EXISTS synced_count_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS synced_count_name TEXT;
