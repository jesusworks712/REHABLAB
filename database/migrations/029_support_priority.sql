-- Migración 029: prioridad en tickets de soporte
-- Permite clasificar tickets como normal / media / alta / urgente.

ALTER TABLE support_tickets
  ADD COLUMN IF NOT EXISTS priority VARCHAR(20) NOT NULL DEFAULT 'normal'
  CHECK (priority IN ('normal', 'media', 'alta', 'urgente'));
