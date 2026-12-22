-- Migración 031: agrega 'factura_bacteriologo' al CHECK constraint de supply_notices.
-- Sin esto, crear un aviso de tipo factura_bacteriologo falla con violación del CHECK.

ALTER TABLE supply_notices
  DROP CONSTRAINT IF EXISTS supply_notices_kind_check;

ALTER TABLE supply_notices
  ADD CONSTRAINT supply_notices_kind_check
  CHECK (kind IN ('por_agotarse','faltante','factura','factura_bacteriologo','otro','pedido_aprobacion'));
