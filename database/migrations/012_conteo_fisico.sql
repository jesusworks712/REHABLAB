-- 012: conteo físico mensual (bodega y neveras) sobre las tablas physical_inventories / _items
-- del esquema original, que no tenían código.
-- - counted_quantity admite NULL = "todavía no contado" (distinto de contar 0).
-- - Un solo conteo en proceso por bodega; estados en_proceso → finalizado.
-- - Se guarda el costo unitario al momento del conteo y quién aplicó cada ajuste.

BEGIN;

ALTER TABLE physical_inventory_items ALTER COLUMN counted_quantity DROP NOT NULL;
ALTER TABLE physical_inventory_items
    ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14,4),
    ADD COLUMN IF NOT EXISTS adjusted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS adjusted_by UUID REFERENCES users(id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_phys_inv_item_lot ON physical_inventory_items(physical_inventory_id, lot_id);

UPDATE physical_inventories SET status = 'finalizado' WHERE status NOT IN ('en_proceso', 'finalizado');
ALTER TABLE physical_inventories ALTER COLUMN warehouse_id SET NOT NULL;
ALTER TABLE physical_inventories ALTER COLUMN status SET NOT NULL;
ALTER TABLE physical_inventories
    ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS closed_by UUID REFERENCES users(id),
    ADD CONSTRAINT chk_phys_inv_status CHECK (status IN ('en_proceso', 'finalizado'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_phys_inv_abierto ON physical_inventories(warehouse_id) WHERE status = 'en_proceso';

COMMIT;
