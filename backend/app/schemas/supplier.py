"""Schemas de proveedores: ficha, catálogo de productos, incidentes y estadísticas."""

import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

IncidentSeverity = Literal["baja", "media", "alta", "critica"]
RatingLevel = Literal["bueno", "regular", "malo"]

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _limpio(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


class SupplierWrite(BaseModel):
    """Crear o editar un proveedor. Empresa = business_name; contacto = contact_name."""

    code: str = Field(min_length=1, max_length=20)
    business_name: str = Field(min_length=2, max_length=200)
    trade_name: str | None = Field(default=None, max_length=200)
    contact_name: str | None = Field(default=None, max_length=200)
    nit: str | None = Field(default=None, max_length=20)
    phone: str | None = Field(default=None, max_length=50)
    email: str | None = Field(default=None, max_length=255)
    address: str | None = None
    city: str | None = Field(default=None, max_length=100)
    department: str | None = Field(default=None, max_length=100)
    payment_terms_days: int = Field(default=30, ge=0, le=365)
    notes: str | None = None
    is_active: bool = True

    @field_validator("code")
    @classmethod
    def _code(cls, v: str) -> str:
        v = v.strip().upper()
        if not v:
            raise ValueError("El código es obligatorio")
        return v

    @field_validator("business_name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 2:
            raise ValueError("El nombre de la empresa es obligatorio")
        return v

    @field_validator("trade_name", "contact_name", "nit", "phone", "address", "city", "department", "notes")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return _limpio(v)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        v = _limpio(v)
        if v and not _EMAIL.match(v):
            raise ValueError("El correo electrónico no es válido")
        return v.lower() if v else None


class SupplierBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    business_name: str
    trade_name: str | None
    contact_name: str | None
    nit: str | None
    phone: str | None
    email: str | None
    address: str | None
    city: str | None
    department: str | None
    payment_terms_days: int | None
    notes: str | None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class Rating(BaseModel):
    """Calificación 1–5 a partir de los incidentes de los últimos 12 meses."""

    score: float
    level: RatingLevel
    incidents_12m: int


class SupplierListItem(SupplierBase):
    products_count: int
    open_incidents: int
    orders_count: int
    rating: Rating


class SupplierProductWrite(BaseModel):
    product_id: int
    supplier_sku: str | None = Field(default=None, max_length=50)
    unit_price: float | None = Field(default=None, gt=0)
    lead_time_days: int | None = Field(default=None, ge=0, le=365)
    notes: str | None = None

    @field_validator("supplier_sku", "notes")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return _limpio(v)


class SupplierProductRead(BaseModel):
    id: int
    supplier_id: int
    product_id: int
    product_name: str
    internal_code: str | None
    unit: str | None
    presentation: str | None
    supplier_sku: str | None
    unit_price: float | None
    lead_time_days: int | None
    notes: str | None
    updated_at: datetime


class IncidentCreate(BaseModel):
    """El tipo sale del catálogo de incidentes (`incident_types`); la columna antigua se llena con su categoría."""

    incident_type_id: int
    severity: IncidentSeverity
    description: str = Field(min_length=5, max_length=4000)
    order_id: int | None = None
    lot_id: int | None = None
    evidence: str | None = Field(default=None, max_length=4000)
    corrective_action: str | None = Field(default=None, max_length=4000)
    due_date: date | None = None
    responsible: str | None = Field(default=None, max_length=150)

    @field_validator("description")
    @classmethod
    def _desc(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 5:
            raise ValueError("Describe el incidente (mínimo 5 caracteres)")
        return v

    @field_validator("evidence", "corrective_action", "responsible")
    @classmethod
    def _opt(cls, v: str | None) -> str | None:
        return _limpio(v)


class IncidentTypeRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    category: str
    sub_criterion: str
    observations: str | None


class IncidentTypeGroup(BaseModel):
    category: str
    types: list[IncidentTypeRead]


class IncidentUpdate(BaseModel):
    """Agregar la resolución (cierra el incidente) o corregir severidad/descripción."""

    resolution: str | None = Field(default=None, max_length=4000)
    severity: IncidentSeverity | None = None
    description: str | None = Field(default=None, min_length=5, max_length=4000)
    resolved: bool | None = None

    @field_validator("resolution", "description")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return _limpio(v)


class IncidentRead(BaseModel):
    id: int
    supplier_id: int
    supplier_name: str
    order_id: int | None
    order_number: str | None
    lot_id: int | None
    lot_number: str | None
    incident_type: str  # antiguo (slug) o categoría del catálogo en los nuevos
    incident_type_id: int | None = None
    incident_type_code: str | None = None  # PROV8000…
    incident_type_name: str | None = None  # sub criterio
    incident_category: str | None = None  # Oportunidad, Calidad, Ninguno (o None si es un tipo antiguo sin código)
    severity: IncidentSeverity
    description: str
    evidence: str | None = None
    corrective_action: str | None = None
    due_date: date | None = None
    responsible: str | None = None
    resolution: str | None
    resolved_at: datetime | None
    resolved_by_name: str | None
    reported_by_name: str | None
    created_at: datetime
    evidence_count: int = 0
    evidence_files: list[dict] = []


class SupplierOrderRow(BaseModel):
    id: int
    order_number: str
    status: str
    created_at: datetime
    items_count: int
    total: float
    expected_delivery: date | None
    received_at: datetime | None


class SupplierStats(BaseModel):
    total_orders: int
    open_orders: int
    received_orders: int
    total_amount: float  # pedidos aprobados o recibidos (sin borradores ni cancelados)
    avg_delivery_days: float | None  # de la aprobación a la recepción completa
    incidents_total: int
    incidents_open: int
    rating: Rating


class SupplierDetail(SupplierBase):
    products: list[SupplierProductRead]
    orders: list[SupplierOrderRow]
    incidents: list[IncidentRead]
    stats: SupplierStats
