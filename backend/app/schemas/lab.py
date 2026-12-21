"""Schemas de entrada de los módulos del flujo real del laboratorio (migración 006).

Las respuestas de consulta (cuadrículas, resúmenes, reportes) se devuelven como diccionarios
armados en los services; aquí se validan los datos que llegan del usuario.
"""

import uuid
from datetime import date
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.schemas.auth import UserRole


def _limpio(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


class ReasonIn(BaseModel):
    reason: str = Field(min_length=5, max_length=1000)


# ---------------------------------------------------------------- Kardex
class KardexEntryCreate(BaseModel):
    product_id: int
    lot_id: int | None = None
    entry_date: date
    entry_type: Literal["ingreso", "salida", "devolucion"]
    quantity: float = Field(gt=0, le=1_000_000)
    notes: str | None = Field(default=None, max_length=500)
    # Solo admin/coordinador: registrar en nombre de un bacteriólogo
    user_id: uuid.UUID | None = None

    _n = field_validator("notes")(_limpio)


# ---------------------------------------------------------------- Equipos
class EquipmentWrite(BaseModel):
    section_id: int
    name: str = Field(min_length=2, max_length=200)
    brand: str | None = Field(default=None, max_length=100)
    model: str | None = Field(default=None, max_length=100)
    serial_number: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=1000)
    is_active: bool = True
    procedure_ids: list[int] = Field(default_factory=list, max_length=500)

    _c = field_validator("name", "brand", "model", "serial_number", "notes")(_limpio)


# ---------------------------------------------------------------- Traslados
class TransferCreate(BaseModel):
    lot_id: int
    to_warehouse_id: int
    to_section_id: int | None = None
    quantity: float = Field(gt=0)
    notes: str | None = Field(default=None, max_length=500)


# ---------------------------------------------------------------- Conciliación
JustificationCategory = Literal["desperdicio", "calibracion", "control_calidad", "repeticion", "error_registro", "otro"]


class JustifyIn(BaseModel):
    category: JustificationCategory
    justification: str = Field(min_length=5, max_length=1000)


# ---------------------------------------------------------------- Pedido desde la estadística
class SuggestedLine(BaseModel):
    product_id: int
    presentations: float = Field(ge=0, le=100_000)  # 0 = no pedir
    notes: str | None = Field(default=None, max_length=1000)


class SuggestedOrderIn(BaseModel):
    period: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    lines: list[SuggestedLine] = Field(min_length=1, max_length=1000)


# ---------------------------------------------------------------- Usuarios
class UserAdminCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=3, max_length=200)
    role: UserRole
    password: str = Field(min_length=8, max_length=128)
    is_active: bool = True
    section_ids: list[int] = Field(default_factory=list)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        return v.strip().lower()


class UserAdminUpdate(BaseModel):
    full_name: str = Field(min_length=3, max_length=200)
    role: UserRole
    is_active: bool
    section_ids: list[int] = Field(default_factory=list)


class PasswordReset(BaseModel):
    new_password: str = Field(min_length=8, max_length=128)


# ---------------------------------------------------------------- Configuración
class SectionWrite(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    code: str | None = Field(default=None, max_length=20)
    description: str | None = Field(default=None, max_length=500)
    responsible_user_id: uuid.UUID | None = None
    # False = el área se remite a otro laboratorio (no cuenta en pedidos ni conciliación)
    processed_in_lab: bool = True
    is_active: bool = True
    # Control de ambiente (temperatura/humedad) — migración 025
    tracks_environment: bool = False
    env_temp_min: float | None = Field(default=None, ge=-90, le=60)
    env_temp_max: float | None = Field(default=None, ge=-90, le=60)
    env_humidity_min: float | None = Field(default=None, ge=0, le=100)
    env_humidity_max: float | None = Field(default=None, ge=0, le=100)
    # Modo de inventario — migración 030
    inventory_mode: str = Field(default="examenes", pattern="^(examenes|solicitudes)$")

    _c = field_validator("name", "code", "description")(_limpio)


class WarehouseWrite(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    location: str | None = Field(default=None, max_length=200)
    temperature_controlled: bool = False
    temperature_min: float | None = None
    temperature_max: float | None = None
    is_active: bool = True

    _c = field_validator("name", "location")(_limpio)


class UnitWrite(BaseModel):
    name: str = Field(min_length=1, max_length=50)
    abbreviation: str = Field(min_length=1, max_length=10)

    _c = field_validator("name", "abbreviation")(_limpio)


class ConfigUpdate(BaseModel):
    value: str = Field(min_length=0, max_length=500)


# ---------------------------------------------------------------- Bodega (014)
class RequestItemIn(BaseModel):
    product_id: int
    quantity: float = Field(gt=0, le=100_000)


class RequestCreate(BaseModel):
    """Solicitud de reactivos/insumos del bacteriólogo a la bodega."""

    items: list[RequestItemIn] = Field(min_length=1, max_length=40)
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("items")
    @classmethod
    def _sin_repetidos(cls, items: list[RequestItemIn]) -> list[RequestItemIn]:
        ids = [i.product_id for i in items]
        if len(ids) != len(set(ids)):
            raise ValueError("Un producto aparece dos veces en la solicitud: junte las cantidades en una línea")
        return items


class DeliveryLineIn(BaseModel):
    item_id: int
    lot_id: int
    quantity: float = Field(gt=0, le=100_000)


class DeliverIn(BaseModel):
    """Entrega de una solicitud: de qué lote sale cada cantidad (puede ser menos de lo pedido)."""

    lines: list[DeliveryLineIn] = Field(min_length=1, max_length=120)
    notes: str | None = Field(default=None, max_length=1000)


class TemperatureIn(BaseModel):
    warehouse_id: int
    reading_date: date | None = None  # por defecto, hoy (hora de Bogotá)
    shift: Literal["am", "pm"]
    temperature: float = Field(ge=-90, le=60)
    action_taken: str | None = Field(default=None, max_length=1000)


class TemperatureCorrection(BaseModel):
    temperature: float = Field(ge=-90, le=60)
    action_taken: str | None = Field(default=None, max_length=1000)
    reason: str = Field(min_length=5, max_length=1000)


class SectionEnvironmentIn(BaseModel):
    section_id: int
    reading_date: date | None = None
    shift: Literal["am", "pm"]
    temperature: float | None = Field(default=None, ge=-90, le=60)
    humidity: float | None = Field(default=None, ge=0, le=100)
    action_taken: str | None = Field(default=None, max_length=1000)


class SectionEnvironmentCorrection(BaseModel):
    temperature: float | None = Field(default=None, ge=-90, le=60)
    humidity: float | None = Field(default=None, ge=0, le=100)
    action_taken: str | None = Field(default=None, max_length=1000)
    reason: str = Field(min_length=5, max_length=1000)


# --- Avisos de la bodega (migración 015) ---
class NoticeCreate(BaseModel):
    kind: Literal["por_agotarse", "faltante"]
    message: str = Field(min_length=3, max_length=2000)
    product_id: int | None = None
    priority: Literal["normal", "importante"] = "normal"


class NoticeAttend(BaseModel):
    response: str | None = Field(default=None, max_length=2000)


class NoticeEscalate(BaseModel):
    message: str = Field(min_length=3, max_length=2000)
