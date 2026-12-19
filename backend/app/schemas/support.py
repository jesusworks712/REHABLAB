"""Schemas Pydantic para el módulo de soporte (migraciones 023–024)."""

import uuid
from datetime import datetime
from pydantic import BaseModel, Field


class AttachmentOut(BaseModel):
    id: int
    original_name: str
    mime_type: str
    file_size: int
    message_id: int | None = None
    purged_at: datetime | None
    created_at: datetime

    model_config = {"from_attributes": True}


class MessageOut(BaseModel):
    id: int
    sender_id: uuid.UUID
    sender_name: str
    is_admin: bool
    content: str
    attachments: list[AttachmentOut]
    created_at: datetime

    model_config = {"from_attributes": True}


class TicketCreate(BaseModel):
    title: str = Field(max_length=200)
    description: str | None = None
    ticket_type: str = Field(default="error", pattern="^(error|mejora|pregunta)$")
    priority: str = Field(default="normal", pattern="^(normal|media|alta|urgente)$")


class TicketUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    description: str | None = None
    ticket_type: str | None = Field(default=None, pattern="^(error|mejora|pregunta)$")
    priority: str | None = Field(default=None, pattern="^(normal|media|alta|urgente)$")


class TicketRespond(BaseModel):
    admin_response: str | None = None


class TicketSummary(BaseModel):
    id: int
    ticket_number: str
    title: str
    ticket_type: str
    status: str
    priority: str = "normal"
    created_by_name: str
    created_by_role: str
    submitted_at: datetime | None
    resolved_at: datetime | None
    has_response: bool
    attachment_count: int
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class TicketDetail(TicketSummary):
    description: str | None
    admin_response: str | None
    responded_by_name: str | None
    responded_at: datetime | None
    archived_at: datetime | None
    attachments: list[AttachmentOut]
    messages: list[MessageOut] = []
