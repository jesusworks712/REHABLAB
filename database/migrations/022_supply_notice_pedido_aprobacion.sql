-- Migración 022: agrega 'pedido_aprobacion' al tipo permitido de supply_notices.
-- Sin esto, enviar un pedido a aprobación falla con violación del CHECK constraint.

ALTER TABLE supply_notices
  DROP CONSTRAINT supply_notices_kind_check;

ALTER TABLE supply_notices
  ADD CONSTRAINT supply_notices_kind_check
  CHECK (kind IN ('por_agotarse','faltante','factura','otro','pedido_aprobacion'));
