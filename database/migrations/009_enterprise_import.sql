-- =============================================================================
-- 009 — Importación de estadísticas de Enterprise
--
-- Elizabeth (ECLAVIJO) descarga de Enterprise el informe de estadísticas en .xlsx
-- ("Estadísticas por: Área" o "por: Laboratorio,Pruebas") y lo sube a RehabLab.
-- Se INTEGRA a las tablas existentes (decisión del 2026-12-03), sin tablas paralelas:
--   * áreas de Enterprise      -> lab_sections.enterprise_name
--   * CUPS nuevos del archivo  -> procedures con needs_review = TRUE
--   * producción del mes       -> production_imports (source = 'enterprise') + production_records
--   * PORTAFOLIO / DRA PILAR   -> ordering_statistics y el pedido sugerido que ya existen
-- Rol nuevo `estadistica`: importa Enterprise y ve producción, estadística y plan de compras.
--
-- Aplicar como vitalab:
--   psql -U vitalab -d vitalab_db -f database/migrations/009_enterprise_import.sql
-- =============================================================================

-- ADD VALUE no se puede usar en la misma transacción en que se crea: va suelto, antes del BEGIN
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'estadistica';

BEGIN;

-- Áreas de Enterprise: el texto exacto del informe ("QUIM QUIMICA") enlaza con la sección
ALTER TABLE lab_sections ADD COLUMN IF NOT EXISTS enterprise_name VARCHAR(200);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lab_sections_enterprise_name
    ON lab_sections (UPPER(enterprise_name)) WHERE enterprise_name IS NOT NULL;

-- Procedimientos creados solos al importar un CUPS desconocido: quedan por revisar
ALTER TABLE procedures ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT FALSE;

-- Importaciones: origen y resumen del informe de Enterprise
ALTER TABLE production_imports
    ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'cubo',
    ADD COLUMN IF NOT EXISTS enterprise_format VARCHAR(20),
    ADD COLUMN IF NOT EXISTS enterprise_user VARCHAR(100),
    ADD COLUMN IF NOT EXISTS start_date DATE,
    ADD COLUMN IF NOT EXISTS end_date DATE,
    ADD COLUMN IF NOT EXISTS total_tests INTEGER,
    ADD COLUMN IF NOT EXISTS total_orders INTEGER,
    ADD COLUMN IF NOT EXISTS total_patient_price NUMERIC(15, 2),
    ADD COLUMN IF NOT EXISTS sheets JSONB;

DO $$ BEGIN
    ALTER TABLE production_imports ADD CONSTRAINT ck_production_imports_source
        CHECK (source IN ('cubo', 'enterprise'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE production_imports ADD CONSTRAINT ck_production_imports_enterprise_format
        CHECK (enterprise_format IS NULL OR enterprise_format IN ('POR_AREA', 'POR_LABORATORIO'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Registros: órdenes y "precio paciente" de Enterprise (lo que pagaron los pacientes
-- directamente; NO es la tarifa del contrato, por eso no va en unit_price)
ALTER TABLE production_records
    ADD COLUMN IF NOT EXISTS orders INTEGER,
    ADD COLUMN IF NOT EXISTS patient_price NUMERIC(15, 2);

-- Las 18 áreas de Enterprise. Se enlazan con la sección existente por código o nombre;
-- si no hay ninguna, se crea. Áreas que aparezcan después (p. ej. "mic MYCOBACTERIAS")
-- las crea la importación.
DO $$
DECLARE
    a RECORD;
    sid INTEGER;
BEGIN
    FOR a IN SELECT * FROM (VALUES
        ('QUIM QUIMICA',                        'QUI', 'Química Clínica'),
        ('HEMATO HEMATOLOGIA',                  'HEM', 'Hematología'),
        ('COAG COAGULACION',                    'COA', 'Coagulación'),
        ('MICROS MICROSCOPIA',                  'MCS', 'Microscopía'),
        ('MICRO MICROBIOLOGIA',                 'MIC', 'Microbiología'),
        ('INMUNO INMUNOLOGIA',                  'INM', 'Inmunología'),
        ('COPRO COPROANALISIS',                 'COP', 'Coproanálisis'),
        ('URO UROANALISIS',                     'URO', 'Uroanálisis'),
        ('GAS GASES',                           'GAS', 'Gases Arteriales'),
        ('TUMORAL MARCADORES TUMORALES',        'MAR', 'Marcadores Tumorales'),
        ('Q URI QUIMICA ORINAS',                'QOR', 'Química de Orinas'),
        ('PBA ESP PRUEBAS ESPECIALES',          'PES', 'Pruebas Especiales'),
        ('P RAP PRUEBAS RAPIDAS',               'PRA', 'Pruebas Rápidas'),
        ('BK BACILOSCOPIAS',                    'BK',  'Baciloscopias'),
        ('BIOQ BIOQUIMICA',                     'BIO', 'Bioquímica'),
        ('HELICO HELICOBACTER PILORY ANTIGENO', 'HEL', 'Helicobacter Pylori'),
        ('PAPILOMA VIRUS DEL PAPILOMA',         'VPH', 'Virus del Papiloma'),
        ('QUIMIRE QUIMICA REMISION',            'QRE', 'Química Remisión')
    ) AS t(enterprise_name, code, name) LOOP
        IF EXISTS (SELECT 1 FROM lab_sections WHERE UPPER(enterprise_name) = UPPER(a.enterprise_name)) THEN
            CONTINUE;
        END IF;
        SELECT id INTO sid FROM lab_sections
         WHERE enterprise_name IS NULL AND (code = a.code OR LOWER(name) = LOWER(a.name))
         ORDER BY (code = a.code) DESC LIMIT 1;
        IF sid IS NOT NULL THEN
            UPDATE lab_sections SET enterprise_name = a.enterprise_name WHERE id = sid;
        ELSE
            INSERT INTO lab_sections (name, code, enterprise_name)
            VALUES (a.name,
                    CASE WHEN EXISTS (SELECT 1 FROM lab_sections WHERE code = a.code) THEN NULL ELSE a.code END,
                    a.enterprise_name);
        END IF;
    END LOOP;
END $$;

COMMIT;
