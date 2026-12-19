"""Schemas de pedidos de compra."""

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

OrderStatus = Literal[
    "borrador", "pendiente_aprobacion", "aprobado", "enviado", "parcialmente_recibido", "recibido", "cancelado"
]


class OrderItemWrite(BaseModel):
    product_id: int
    quantity: float = Field(gt=0, le=10_000_000)
    unit_price: float = Field(gt=0, le=1_000_000_000)
    presentation: str | None = Field(default=None, max_length=200)
    item_tax_rate: float = Field(default=0, ge=0, le=100)
    notes: str | None = Field(default=None, max_length=500)


class OrderWrite(BaseModel):
    """Crear un pedido manual o editar un borrador (los ítems reemplazan a los anteriores)."""

    supplier_id: int
    items: list[OrderItemWrite] = Field(min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=4000)
    expected_delivery: date | None = None
    tax_rate: float = Field(default=0, ge=0, le=100)

    @model_validator(mode="after")
    def _sin_repetidos(self) -> "OrderWrite":
        ids = [i.product_id for i in self.items]
        if len(ids) != len(set(ids)):
            raise ValueError("Un producto aparece dos veces en el pedido: suma las cantidades en una sola línea")
        if self.notes is not None:
            self.notes = self.notes.strip() or None
        return self


class ReasonRequest(BaseModel):
    reason: str = Field(min_length=5, max_length=2000)

    @field_validator("reason")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 5:
            raise ValueError("Escribe el motivo (mínimo 5 caracteres)")
        return v


class ReceiveLine(BaseModel):
    """Una línea de recepción = un lote nuevo. Un ítem puede llegar en varios lotes."""

    item_id: int
    quantity: float = Field(gt=0)
    lot_number: str = Field(min_length=1, max_length=100)
    expiry_date: date
    manufacture_date: date | None = None
    # Nevera o bodega de destino de esta línea (si no, la de la recepción): los refrigerados van
    # directo a su nevera (Jair, dic. 2026)
    warehouse_id: int | None = None
    # Temperatura medida al llegar (°C; termómetro 6 minutos). Migración 015
    arrival_temperature: float | None = Field(default=None, ge=-90, le=60)

    @model_validator(mode="after")
    def _validar(self) -> "ReceiveLine":
        self.lot_number = self.lot_number.strip()
        if not self.lot_number:
            raise ValueError("El número de lote es obligatorio")
        if self.manufacture_date and self.expiry_date <= self.manufacture_date:
            raise ValueError("La fecha de vencimiento debe ser posterior a la de fabricación")
        return self


class ReceiveIncident(BaseModel):
    """Incidente detectado al recibir: se registra en la misma transacción, asociado al pedido."""

    incident_type_id: int
    severity: Literal["baja", "media", "alta", "critica"] = "media"
    description: str = Field(min_length=5, max_length=4000)
    evidence: str | None = Field(default=None, max_length=4000)


class ReceiveRequest(BaseModel):
    lines: list[ReceiveLine] = Field(min_length=1, max_length=400)
    warehouse_id: int
    invoice_number: str | None = Field(default=None, max_length=50)
    notes: str | None = Field(default=None, max_length=2000)
    incident: ReceiveIncident | None = None  # "¿El pedido presenta incidentes?" → Sí


class OrderListItem(BaseModel):
    id: int
    order_number: str
    supplier_id: int
    supplier_name: str
    status: OrderStatus
    items_count: int
    subtotal: float
    total: float
    requested_by_name: str | None
    created_at: datetime
    expected_delivery: date | None
    generated: bool


class OrderItemRead(BaseModel):
    id: int
    product_id: int
    product_name: str
    internal_code: str | None
    skylab_code: str | None
    unit: str | None
    presentation: str | None
    item_tax_rate: float
    quantity: float
    unit_price: float
    total_price: float
    quantity_received: float
    pending: float
    notes: str | None
    in_supplier_catalog: bool


class ReceivedLot(BaseModel):
    lot_id: int
    lot_number: str
    item_id: int
    product_name: str
    quantity: float
    expiry_date: date
    received_date: date
    warehouse: str | None = None
    arrival_temperature: float | None = None


class OrderSupplier(BaseModel):
    id: int
    code: str
    business_name: str
    contact_name: str | None
    nit: str | None
    phone: str | None
    email: str | None
    city: str | None


class OrderDetail(BaseModel):
    id: int
    order_number: str
    status: OrderStatus
    supplier: OrderSupplier
    notes: str | None
    tax_rate: float
    subtotal: float
    tax: float
    total: float
    requested_by: uuid.UUID
    requested_by_name: str | None
    approved_by_name: str | None
    approved_at: datetime | None
    sent_by_name: str | None = None
    sent_at: datetime | None = None
    submitted_at: datetime | None
    rejection_reason: str | None
    cancelled_by_name: str | None
    cancelled_at: datetime | None
    cancel_reason: str | None
    expected_delivery: date | None
    received_at: datetime | None
    generated: bool
    created_at: datetime
    updated_at: datetime
    items: list[OrderItemRead]
    lots: list[ReceivedLot]


class SkippedProduct(BaseModel):
    product_id: int
    product_name: str
    reason: str


class GenerateResult(BaseModel):
    orders: list[OrderListItem]
    skipped: list[SkippedProduct]
