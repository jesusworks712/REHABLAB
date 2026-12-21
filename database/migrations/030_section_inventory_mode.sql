-- Migración 030: modo de inventario por sección
-- Permite que cada sección declare si sus reactivos se descuentan al registrar exámenes
-- (modo 'examenes', comportamiento previo) o si el inventario lo maneja Jair a través de
-- solicitudes de reactivos (modo 'solicitudes', sin doble descuento).

ALTER TABLE lab_sections
  ADD COLUMN IF NOT EXISTS inventory_mode VARCHAR(20) NOT NULL DEFAULT 'examenes'
    CHECK (inventory_mode IN ('examenes', 'solicitudes'));

COMMENT ON COLUMN lab_sections.inventory_mode IS
  'examenes = el sistema descuenta FEFO al registrar exámenes (comportamiento estándar). '
  'solicitudes = el inventario se mueve solo vía solicitudes a bodega; el registro de exámenes '
  'guarda el costo estimado de la receta pero no descuenta stock.';
