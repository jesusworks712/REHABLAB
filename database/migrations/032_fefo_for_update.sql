-- Migración 032: agrega FOR UPDATE al SELECT de consume_product_fefo()
-- para evitar condiciones de carrera cuando dos sesiones registran exámenes
-- del mismo producto simultáneamente.

CREATE OR REPLACE FUNCTION consume_product_fefo(
    p_product_id INTEGER,
    p_quantity NUMERIC,
    p_procedure_log_id BIGINT,
    p_user_id UUID,
    p_warehouse_id INTEGER DEFAULT NULL
)
RETURNS TABLE (
    lot_id INTEGER,
    lot_number VARCHAR,
    quantity_consumed NUMERIC,
    unit_cost NUMERIC,
    expiry_date DATE
) AS $$
DECLARE
    remaining NUMERIC := p_quantity;
    lot_record RECORD;
    consumed NUMERIC;
BEGIN
    FOR lot_record IN
        SELECT l.id, l.lot_number, l.current_quantity, l.unit_cost, l.expiry_date
        FROM lots l
        WHERE l.product_id = p_product_id
          AND l.status = 'disponible'
          AND l.expiry_date >= CURRENT_DATE
          AND l.current_quantity > 0
          AND (p_warehouse_id IS NULL OR l.warehouse_id = p_warehouse_id)
        ORDER BY l.expiry_date ASC, l.received_date ASC
        FOR UPDATE OF l
    LOOP
        EXIT WHEN remaining <= 0;

        consumed := LEAST(lot_record.current_quantity, remaining);

        UPDATE lots SET
            current_quantity = current_quantity - consumed,
            status = CASE
                WHEN current_quantity - consumed <= 0 THEN 'agotado'::lot_status
                ELSE status
            END
        WHERE id = lot_record.id;

        INSERT INTO inventory_movements (lot_id, movement_type, quantity, unit_cost_at_movement,
                                         procedure_log_id, warehouse_id, created_by)
        VALUES (lot_record.id, 'salida', consumed, lot_record.unit_cost,
                p_procedure_log_id, p_warehouse_id, p_user_id);

        remaining := remaining - consumed;

        lot_id := lot_record.id;
        lot_number := lot_record.lot_number;
        quantity_consumed := consumed;
        unit_cost := lot_record.unit_cost;
        expiry_date := lot_record.expiry_date;
        RETURN NEXT;
    END LOOP;

    IF remaining > 0 THEN
        RAISE EXCEPTION 'Stock insuficiente para producto %. Faltan % unidades.',
            p_product_id, remaining;
    END IF;
END;
$$ LANGUAGE plpgsql;
