-- ============================================================
-- Migración 008: catálogo oficial de tipos de incidente de SKYLAB (PROV0000–PROV8012)
-- ============================================================
-- * incident_types: catálogo con código, categoría (Oportunidad / Calidad / Ninguno), sub criterio
--   y observaciones, igual que en skylab.colsanitas.com.
-- * supplier_incidents.incident_type_id: los incidentes nuevos usan el catálogo. La columna antigua
--   incident_type (VARCHAR) se conserva por compatibilidad y se llena con la categoría
--   ('oportunidad', 'calidad', 'ninguno').
-- * Los incidentes ya registrados se enlazan con el código equivalente cuando la correspondencia es
--   clara; los demás (producto dañado, otro…) quedan sin código.
-- Idempotente: se puede correr más de una vez.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS incident_types (
    id SERIAL PRIMARY KEY,
    code VARCHAR(10) NOT NULL UNIQUE,  -- PROV0000, PROV8000, etc.
    category VARCHAR(20) NOT NULL,     -- 'Oportunidad', 'Calidad', 'Ninguno'
    sub_criterion TEXT NOT NULL,       -- Sub Criterio de SKYLAB
    observations TEXT,                 -- Observaciones / descripción larga de SKYLAB
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_incident_types_category CHECK (category IN ('Oportunidad', 'Calidad', 'Ninguno'))
);
COMMENT ON TABLE incident_types IS 'Catálogo oficial de tipos de incidente de proveedor de SKYLAB (Colsanitas)';

INSERT INTO incident_types (code, category, sub_criterion, observations) VALUES
('PROV0000', 'Ninguno', 'No presenta incidentes', 'No presenta incidentes'),
('PROV8000', 'Oportunidad', 'Oportunidad en la entrega del pedido solicitado', 'Entrega en fechas posteriores a las acordadas del pedido solicitado por parte de los proveedores.'),
('PROV8001', 'Oportunidad', 'Cumplimiento de la cantidad solicitada en el pedido', 'Entrega incompleta de los productos solicitados en el pedido (cantidad solicitada vs cantidad entregada).'),
('PROV8001B', 'Oportunidad', 'Suministros vencidos', 'Entrega de suministros que presenta fecha de vencimiento no adecuada para el uso del producto.'),
('PROV8002', 'Calidad', 'Condiciones adecuadas de transporte', 'Transporte de suministros por parte del proveedor en condiciones inadecuadas para su conservación.'),
('PROV8003', 'Calidad', 'Calidad del suministro durante la ejecución del proceso', 'Suministros que presentan fallas o problemas durante la ejecución del proceso.'),
('PROV8004', 'Oportunidad', 'Oportunidad en la realización de mantenimiento correctivo a equipos en comodato', 'Realización del mantenimiento correctivo a los equipos en comodato en fechas posteriores a las solicitadas.'),
('PROV8005', 'Oportunidad', 'Oportunidad en la realización de mantenimiento preventivo a equipos en comodato', 'Realización del mantenimiento preventivo a los equipos en comodato en fechas posteriores a las programadas.'),
('PROV8006', 'Oportunidad', 'Oportunidad en la realización de la asesoría de mantenimiento a equipos en comodato', 'Realización de la asesoría de mantenimiento solicitada a los proveedores en fechas posteriores a las acordadas.'),
('PROV8007', 'Calidad', 'Entrega del control de calidad del mismo lote de producción', 'Cambio frecuente del lote de producción de los controles de calidad suministrados por el proveedor.'),
('PROV8008', 'Oportunidad', 'Oportunidad en la entrega del reactivo o protección del servicio', 'Entrega del reactivo o protección del servicio en fechas posteriores a las acordadas.'),
('PROV8009', 'Oportunidad', 'Asesoría de control de calidad solicitada a los proveedores', 'Realización de la asesoría de control de calidad solicitada a los proveedores en fechas posteriores a las acordadas.'),
('PROV8010', 'Oportunidad', 'Oportunidad en la entrega de resultados de control de calidad externo', 'Entrega de los resultados de control de calidad externo en fechas posteriores a las establecidas.'),
('PROV8011', 'Oportunidad', 'Oportunidad en la entrega de las facturas por parte del proveedor', 'Entrega de la factura por parte del proveedor con información errónea o que presenta inconsistencias.'),
('PROV8012', 'Calidad', 'Diligenciamiento adecuado de las facturas entregadas por el proveedor', 'Factura entregada por el proveedor con información errónea o inconsistente.')
ON CONFLICT (code) DO NOTHING;

ALTER TABLE supplier_incidents ADD COLUMN IF NOT EXISTS incident_type_id INTEGER REFERENCES incident_types(id);
CREATE INDEX IF NOT EXISTS idx_incidents_type ON supplier_incidents(incident_type_id);
COMMENT ON COLUMN supplier_incidents.incident_type_id IS 'Tipo SKYLAB (incident_types). La columna incident_type queda por compatibilidad';

-- La columna antigua ahora también admite la categoría del catálogo
ALTER TABLE supplier_incidents DROP CONSTRAINT IF EXISTS chk_incident_type;
ALTER TABLE supplier_incidents ADD CONSTRAINT chk_incident_type CHECK (incident_type IN (
    'entrega_tardia', 'producto_danado', 'cantidad_incorrecta', 'producto_vencido',
    'oportunidad_entrega', 'cantidad_entrega', 'mantenimiento_preventivo', 'condiciones_transporte',
    'calidad_insumos', 'calidad_lote_produccion', 'asesoria_control_calidad', 'oportunidad_resultados',
    'facturacion', 'otro',
    'oportunidad', 'calidad', 'ninguno'
));

-- Incidentes existentes: enlazar con el código SKYLAB equivalente (solo correspondencias claras)
UPDATE supplier_incidents si SET incident_type_id = it.id
FROM incident_types it, (VALUES
    ('entrega_tardia', 'PROV8000'), ('oportunidad_entrega', 'PROV8000'),
    ('cantidad_incorrecta', 'PROV8001'), ('cantidad_entrega', 'PROV8001'),
    ('producto_vencido', 'PROV8001B'),
    ('condiciones_transporte', 'PROV8002'),
    ('calidad_insumos', 'PROV8003'),
    ('mantenimiento_preventivo', 'PROV8005'),
    ('calidad_lote_produccion', 'PROV8007'),
    ('asesoria_control_calidad', 'PROV8009'),
    ('oportunidad_resultados', 'PROV8010'),
    ('facturacion', 'PROV8012')
) AS m(old_type, code)
WHERE si.incident_type = m.old_type AND it.code = m.code AND si.incident_type_id IS NULL;

COMMIT;
