-- 007: detalle de incidentes de proveedor (formato SKYLAB: oportunidad y calidad)
-- El tipo (Oportunidad / Calidad) se deriva de incident_type:
--   Oportunidad: oportunidad_entrega, cantidad_entrega, mantenimiento_preventivo
--   Calidad:     condiciones_transporte, calidad_insumos, calidad_lote_produccion
-- Idempotente: se puede correr más de una vez.

ALTER TABLE supplier_incidents ADD COLUMN IF NOT EXISTS evidence TEXT;
ALTER TABLE supplier_incidents ADD COLUMN IF NOT EXISTS corrective_action TEXT;
ALTER TABLE supplier_incidents ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE supplier_incidents ADD COLUMN IF NOT EXISTS responsible VARCHAR(150);

COMMENT ON COLUMN supplier_incidents.evidence IS 'Evidencia del incidente (texto: fotos, remisión, temperatura, etc.)';
COMMENT ON COLUMN supplier_incidents.corrective_action IS 'Acción correctiva solicitada al proveedor';
COMMENT ON COLUMN supplier_incidents.due_date IS 'Fecha límite para la acción correctiva';
COMMENT ON COLUMN supplier_incidents.responsible IS 'Responsable de la acción correctiva (persona del proveedor o del laboratorio)';
