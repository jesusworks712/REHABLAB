-- =============================================================================
-- Migración 017: Borrador digital del Kardex de bodega
-- Permite a Jair llenar su Kardex mensual directamente en la aplicación,
-- guardando los datos como borrador antes de confirmar la importación.
-- =============================================================================

CREATE TABLE IF NOT EXISTS warehouse_kardex_drafts (
    id          SERIAL PRIMARY KEY,
    period      CHAR(7)  NOT NULL UNIQUE,          -- 'AAAA-MM'
    rows        JSONB    NOT NULL DEFAULT '[]',    -- filas del kardex
    status      VARCHAR(20) NOT NULL DEFAULT 'borrador'
                    CHECK (status IN ('borrador', 'importado')),
    created_by  UUID REFERENCES users(id),
    updated_by  UUID REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE warehouse_kardex_drafts IS
  'Borrador del Kardex mensual de bodega (AD-LAB-FOK-01). Una fila por período.';
COMMENT ON COLUMN warehouse_kardex_drafts.rows IS
  'Array JSONB: [{hoja, nombre, lote, vencimiento, invima, fabricante, proveedor, '
  'saldo_anterior, total_entradas, total_salidas, dias_entradas, dias_salidas}]';
