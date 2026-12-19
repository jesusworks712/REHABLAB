-- Migracion 021: IVA por linea de pedido
-- Permite que cada producto de un pedido tenga su propio porcentaje de IVA (0, 5 o 19 %)

ALTER TABLE purchase_order_items
    ADD COLUMN IF NOT EXISTS item_tax_rate NUMERIC(5, 2);
