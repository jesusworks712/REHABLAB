-- Migración 001: consume_product_fefo() no toma lotes vencidos por fecha.
-- Para bases creadas antes de este cambio. Ejecutar como dueño de la función:
--   psql -U vitalab -d vitalab_db -f database/migrations/001_fefo_excluir_vencidos.sql
-- Reversible: volver a ejecutar la versión anterior de la función (sin el filtro de expiry_date).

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
          AND l.status = 'disponible'                -- excluye 'vencido', 'agotado', etc.
          AND l.expiry_date >= CURRENT_DATE          -- y lotes vencidos por fecha aún no marcados
          AND l.current_quantity > 0
          AND (p_warehouse_id IS NULL OR l.warehouse_id = p_warehouse_id)
        ORDER BY l.expiry_date ASC, l.received_date ASC  -- FEFO
    LOOP
        EXIT WHEN remaining <= 0;

        consumed := LEAST(lot_record.current_quantity, remaining);

        -- Descontar del lote
        UPDATE lots SET
            current_quantity = current_quantity - consumed,
            status = CASE
                WHEN current_quantity - consumed <= 0 THEN 'agotado'::lot_status
                ELSE status
            END
        WHERE id = lot_record.id;

        -- Registrar movimiento
        INSERT INTO inventory_movements (lot_id, movement_type, quantity, unit_cost_at_movement,
                                         procedure_log_id, warehouse_id, created_by)
        VALUES (lot_record.id, 'salida', consumed, lot_record.unit_cost,
                p_procedure_log_id, p_warehouse_id, p_user_id);

        remaining := remaining - consumed;

        -- Retornar detalle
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
