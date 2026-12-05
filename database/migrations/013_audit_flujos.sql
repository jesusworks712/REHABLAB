-- 013: destinatario y tipo de evento en la auditoría (mapa de actividad del sistema).
-- Solo las acciones que son interacciones entre personas o roles llenan estas columnas;
-- las demás (catálogo, login…) quedan en NULL. El histórico se completa solo cuando el
-- destinatario se deduce con certeza de la tabla del flujo (pedidos y traslados).

BEGIN;

ALTER TABLE audit_log
    ADD COLUMN IF NOT EXISTS target_user_id UUID REFERENCES users(id),
    ADD COLUMN IF NOT EXISTS target_role user_role,
    ADD COLUMN IF NOT EXISTS section_id INTEGER REFERENCES lab_sections(id),
    ADD COLUMN IF NOT EXISTS event_type VARCHAR(30);

CREATE INDEX IF NOT EXISTS idx_audit_flow ON audit_log (created_at, event_type) WHERE event_type IS NOT NULL;

-- Pedidos: enviar a aprobación va a coordinación; aprobar, devolver y recibir van a quien pidió
UPDATE audit_log a SET event_type = 'solicitud', target_role = 'coordinador'
WHERE a.entity_type = 'purchase_order' AND a.action = 'submit' AND a.event_type IS NULL;

UPDATE audit_log a
SET event_type = CASE a.action WHEN 'approve' THEN 'aprobacion' WHEN 'reject' THEN 'devolucion' ELSE 'recepcion' END,
    target_user_id = po.requested_by
FROM purchase_orders po
WHERE a.entity_type = 'purchase_order' AND a.action IN ('approve', 'reject', 'receive')
  AND a.event_type IS NULL AND po.id::text = a.entity_id;

-- Traslados: confirmar = entrega a quien lo solicitó; rechazar = devolución
UPDATE audit_log a
SET event_type = CASE a.action WHEN 'confirm' THEN 'entrega' ELSE 'devolucion' END,
    target_user_id = t.requested_by, section_id = t.to_section_id
FROM section_transfers t
WHERE a.entity_type = 'section_transfer' AND a.action IN ('confirm', 'reject')
  AND a.event_type IS NULL AND t.id::text = a.entity_id;

UPDATE audit_log a SET event_type = 'solicitud', section_id = t.to_section_id
FROM section_transfers t
WHERE a.entity_type = 'section_transfer' AND a.action = 'create'
  AND a.event_type IS NULL AND t.id::text = a.entity_id;

COMMIT;
