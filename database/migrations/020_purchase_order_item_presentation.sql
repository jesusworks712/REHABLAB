-- Migración 020: campo presentación en ítems de pedido
-- Permite a Jair especificar la presentación del producto al pedir (ej: "Caja x 100", "Frasco", etc.)

ALTER TABLE purchase_order_items
    ADD COLUMN IF NOT EXISTS presentation VARCHAR(200);
