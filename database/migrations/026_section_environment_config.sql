-- Migración 026: Configurar control de temperatura y humedad por sección
-- Mapeo del Excel "FORMATO EN BLANCO TEMPERATURAS LABORATORIO"
-- Formato FOTH-01: temperatura 15–30 °C, humedad 30–75 %

-- 1. Secciones existentes que coinciden con áreas del Excel
UPDATE lab_sections SET
    tracks_environment = TRUE,
    env_temp_min = 15, env_temp_max = 30,
    env_humidity_min = 30, env_humidity_max = 75
WHERE id IN (
    4,   -- Inmunología  (INMUNO QUIMICA)
    3,   -- Microbiología (MICROBIOLOGIA)
    7,   -- Coagulación   (COAGULACION-MICROSCOPIA)
    12,  -- Microscopía   (COAGULACION-MICROSCOPIA)
    13   -- Pruebas Especiales (MUESTRAS ESPECIALES)
);

-- 2. Nuevas áreas físicas que no tienen sección equivalente en la BD
INSERT INTO lab_sections (name, code, tracks_environment, env_temp_min, env_temp_max, env_humidity_min, env_humidity_max)
VALUES
    ('Bodega Principal',    'BDP', TRUE, 15, 30, 30, 75),
    ('Insumos 1',           'INS1', TRUE, 15, 30, 30, 75),
    ('Insumos 2',           'INS2', TRUE, 15, 30, 30, 75),
    ('Centrifugación',      'CEN', TRUE, 15, 30, 30, 75),
    ('Toma de Muestras 1',  'TM1', TRUE, 15, 30, 30, 75),
    ('Toma de Muestras 2',  'TM2', TRUE, 15, 30, 30, 75),
    -- Baño serológico e incubadora: solo temperatura (36–38 °C), sin humedad
    ('Baño Serológico',     'BAS', TRUE, 36, 38, NULL, NULL),
    ('Incubadora',          'INC', TRUE, 36, 38, NULL, NULL)
ON CONFLICT DO NOTHING;
