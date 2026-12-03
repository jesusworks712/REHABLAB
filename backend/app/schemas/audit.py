"""Schemas del log de auditoría."""

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel


class AuditEntry(BaseModel):
    id: int
    created_at: datetime
    user_id: uuid.UUID | None
    user_name: str | None
    user_email: str | None
    action: str
    entity_type: str
    entity_id: str | None
    category: str | None
    description: str
    old_values: dict[str, Any] | None
    new_values: dict[str, Any] | None
    ip_address: str | None
    user_agent: str | None


class AuditUser(BaseModel):
    id: uuid.UUID
    full_name: str
    email: str


class AuditScope(BaseModel):
    """Categorías que el rol del usuario puede consultar."""

    categories: list[str]
