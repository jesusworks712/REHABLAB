-- Migración 018: vista vw_kardex enriquecida con bodega, proveedor y sección
-- para que el módulo de movimientos sea más específico y detallado.

BEGIN;

CREATE OR REPLACE VIEW vw_kardex AS
SELECT
    p.id AS product_id,
    p.name AS product_name,
    p.internal_code,
    l.lot_number,
    im.id AS movement_id,
    im.movement_type,
    im.quantity,
    im.unit_cost_at_movement,
    im.quantity * im.unit_cost_at_movement AS total_value,
    im.reference_document,
    im.reason,
    u.full_name AS performed_by,
    im.created_at AS movement_date,
    -- Columnas nuevas (018)
    w.name AS warehouse_name,
    s.business_name AS supplier_name,
    ls.name AS section_name,
    l.expiry_date AS lot_expiry_date
FROM inventory_movements im
JOIN lots l ON l.id = im.lot_id
JOIN products p ON p.id = l.product_id
LEFT JOIN users u ON u.id = im.created_by
LEFT JOIN warehouses w ON w.id = COALESCE(im.warehouse_id, l.warehouse_id)
LEFT JOIN suppliers s ON s.id = l.supplier_id
LEFT JOIN lab_sections ls ON ls.id = p.section_id
ORDER BY im.created_at DESC;

COMMENT ON VIEW vw_kardex IS 'Kardex: historial de movimientos por producto y lote, con bodega, proveedor y sección';

COMMIT;
