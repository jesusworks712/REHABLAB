-- Migración 023: Módulo de soporte y mejoras
-- Permite a todos los usuarios reportar fallos y sugerencias al administrador.
-- Los archivos adjuntos se guardan en disco; aquí solo los metadatos.

CREATE TABLE IF NOT EXISTS support_tickets (
    id          SERIAL PRIMARY KEY,
    ticket_number VARCHAR(20) UNIQUE NOT NULL,  -- SUP-0001
    title       VARCHAR(200) NOT NULL,
    description TEXT,
    ticket_type VARCHAR(50)  NOT NULL DEFAULT 'error', -- error | mejora | pregunta
    status      VARCHAR(50)  NOT NULL DEFAULT 'borrador',
    -- borrador → enviado → en_revision → resuelto → archivado
    created_by  UUID NOT NULL REFERENCES users(id),
    admin_response  TEXT,
    responded_by    UUID REFERENCES users(id),
    responded_at    TIMESTAMP WITH TIME ZONE,
    submitted_at    TIMESTAMP WITH TIME ZONE,
    resolved_at     TIMESTAMP WITH TIME ZONE,
    archived_at     TIMESTAMP WITH TIME ZONE,
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_attachments (
    id              SERIAL PRIMARY KEY,
    ticket_id       INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    original_name   VARCHAR(255) NOT NULL,  -- nombre que subió el usuario
    stored_name     VARCHAR(255) NOT NULL UNIQUE,  -- UUID + extensión en disco
    mime_type       VARCHAR(100) NOT NULL,
    file_size       INTEGER NOT NULL,  -- bytes
    purged_at       TIMESTAMP WITH TIME ZONE,  -- NULL = archivo existe; NOT NULL = borrado
    created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_created_by ON support_tickets(created_by);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status     ON support_tickets(status);
CREATE INDEX IF NOT EXISTS idx_support_attachments_ticket ON support_attachments(ticket_id);

-- Secuencia para numeración de tickets
CREATE SEQUENCE IF NOT EXISTS support_ticket_seq START 1 INCREMENT 1;
