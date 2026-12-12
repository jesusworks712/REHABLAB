"""Schemas de lotes."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.catalog import SupplierRead, WarehouseRead

LotStatus = Literal["disponible", "agotado", "vencido", "cuarentena", "retirado"]


class LotCreate(BaseModel):
    """Entrada de un lote nuevo al inventario."""

    product_id: int
    lot_number: str = Field(min_length=1, max_length=100)
    supplier_id: int | None = None
    warehouse_id: int
    initial_quantity: float = Field(gt=0)
    unit_cost: float = Field(gt=0)
    purchase_price: float | None = Field(default=None, ge=0)
    invoice_number: str | None = Field(default=None, max_length=50)
    manufacture_date: date | None = None
    expiry_date: date
    received_date: date | None = None
    certificate_of_analysis: bool = False
    notes: str | None = None

    @model_validator(mode="after")
    def _validar_fechas(self) -> "LotCreate":
        self.lot_number = self.lot_number.strip()
        if not self.lot_number:
            raise ValueError("El número de lote es obligatorio")
        if self.manufacture_date and self.expiry_date <= self.manufacture_date:
            raise ValueError("La fecha de vencimiento debe ser posterior a la de fabricación")
        return self


class LotUpdate(BaseModel):
    """Edición rápida de un lote existente (campos informativos, no cantidades)."""

    supplier_id: int | None = None
    unit_cost: float | None = Field(default=None, gt=0)
    purchase_price: float | None = Field(default=None, ge=0)
    invoice_number: str | None = Field(default=None, max_length=50)
    notes: str | None = None


class LotProductSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    internal_code: str | None


class LotRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    product_id: int
    lot_number: str
    supplier_id: int | None
    supplier: SupplierRead | None
    warehouse_id: int | None
    warehouse: WarehouseRead | None
    initial_quantity: float
    current_quantity: float
    unit_cost: float
    purchase_price: float | None
    invoice_number: str | None
    manufacture_date: date | None
    expiry_date: date
    received_date: date
    status: LotStatus
    certificate_of_analysis: bool | None
    notes: str | None
    arrival_temperature: float | None = None
    created_at: datetime
    product: LotProductSummary | None = None


class LotDetail(LotRead):
    product: LotProductSummary
