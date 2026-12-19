-- Migración 025: control de temperatura y humedad por sección del laboratorio
-- Cada sección (Química, Microbiología, etc.) puede registrar temperatura y humedad
-- ambiente dos veces al día (mañana 7:00 y tarde 2:00), igual que las neveras.

-- 1. Columnas de configuración en lab_sections
ALTER TABLE lab_sections
    ADD COLUMN IF NOT EXISTS tracks_environment BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS env_temp_min       NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS env_temp_max       NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS env_humidity_min   NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS env_humidity_max   NUMERIC(5,2);

-- 2. Tabla de lecturas
CREATE TABLE IF NOT EXISTS section_environment_logs (
    id                  BIGSERIAL PRIMARY KEY,
    section_id          INTEGER       NOT NULL REFERENCES lab_sections(id),
    reading_date        DATE          NOT NULL,
    shift               VARCHAR(2)    NOT NULL CHECK (shift IN ('am','pm')),
    temperature         NUMERIC(5,2),                        -- NULL si la sección solo mide humedad
    humidity            NUMERIC(5,2),                        -- NULL si no se mide humedad
    temp_out_of_range   BOOLEAN       NOT NULL DEFAULT FALSE,
    humidity_out_of_range BOOLEAN     NOT NULL DEFAULT FALSE,
    action_taken        TEXT,
    recorded_by         UUID          NOT NULL REFERENCES users(id),
    recorded_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    corrected_by        UUID          REFERENCES users(id),
    corrected_at        TIMESTAMPTZ,
    correction_reason   TEXT,
    UNIQUE (section_id, reading_date, shift)
);

CREATE INDEX IF NOT EXISTS idx_section_env_logs_date ON section_environment_logs(section_id, reading_date);
