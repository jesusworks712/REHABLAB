"""Schemas de autenticación."""

from typing import Literal

from pydantic import BaseModel, EmailStr, Field, model_validator
from uuid import UUID
from datetime import datetime

# Mismos valores que el ENUM user_role de database/schema.sql
UserRole = Literal["admin", "coordinador", "auxiliar", "compras", "gerencia", "auditor", "bacteriologo", "estadistica", "visor_bodega"]


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str
    role: UserRole = "auxiliar"


class UserResponse(BaseModel):
    id: UUID
    email: str
    full_name: str
    role: str
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class TokenResponse(BaseModel):
    access_token: str
    token_type: str
    user: UserResponse


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)

    @model_validator(mode="after")
    def _distinta(self) -> "PasswordChange":
        if self.new_password == self.current_password:
            raise ValueError("La nueva contraseña debe ser distinta de la actual")
        if self.new_password.strip() != self.new_password or not self.new_password.strip():
            raise ValueError("La contraseña no puede empezar ni terminar con espacios")
        return self
