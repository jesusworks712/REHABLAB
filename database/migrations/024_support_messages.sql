-- Migración 024: Hilo de mensajes en tickets de soporte
-- Permite conversación entre usuario y admin; adjuntos opcionales por mensaje.

CREATE TABLE IF NOT EXISTS support_messages (
    id          SERIAL PRIMARY KEY,
    ticket_id   INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    sender_id   UUID    NOT NULL REFERENCES users(id),
    content     TEXT    NOT NULL,
    is_admin    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Los adjuntos pueden pertenecer a un mensaje (admin o usuario) o al ticket en general
ALTER TABLE support_attachments
    ADD COLUMN IF NOT EXISTS message_id INTEGER REFERENCES support_messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_support_attachments_message ON support_attachments(message_id);
