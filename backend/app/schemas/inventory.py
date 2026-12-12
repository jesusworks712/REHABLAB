"""Schemas de movimientos, stock y kardex."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

MovementType = Literal[
    "entrada", "salida", "ajuste_entrada", "ajuste_salida", "devolucion", "traslado_salida", "traslado_entrada",
]


class MovementCreate(BaseModel):
    """Movimiento manual de inventario.

    - salida: indicar product_id; el sistema descuenta por FEFO.
    - entrada / ajuste_entrada / ajuste_salida: indicar lot_id.
    Los ajustes exigen motivo (trazabilidad).
    """

    movement_type: Literal["entrada", "salida", "ajuste_entrada", "ajuste_salida"]
    quantity: float = Field(gt=0)
    product_id: int | None = None
    lot_id: int | None = None
    warehouse_id: int | None = None
    reason: str | None = Field(default=None, max_length=1000)
    reference_document: str | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def _validar(self) -> "MovementCreate":
        if self.movement_type == "salida" and self.product_id is None:
            raise ValueError("Para una salida indica el producto")
        if self.movement_type != "salida" and self.lot_id is None:
            raise ValueError("Para entradas y ajustes indica el lote")
        if self.movement_type.startswith("ajuste") and not (self.reason and self.reason.strip()):
            raise ValueError("Los ajustes requieren un motivo")
        return self


class LotMovementDetail(BaseModel):
    lot_id: int
    lot_number: str
    quantity: float
    unit_cost: float
    expiry_date: date


class MovementResult(BaseModel):
    movement_type: MovementType
    total_quantity: float
    lots: list[LotMovementDetail]


class StockRow(BaseModel):
    product_id: int
    internal_code: str | None
    product_name: str
    section_id: int | None
    section_name: str | None
    stock_minimum: float | None
    stock_maximum: float | None
    total_stock: float
    active_lots: int
    nearest_expiry: date | None
    weighted_avg_cost: float


class KardexRow(BaseModel):
    movement_id: int
    product_id: int
    product_name: str
    internal_code: str | None
    lot_number: str
    movement_type: MovementType
    quantity: float
    unit_cost_at_movement: float | None
    total_value: float | None
    reference_document: str | None
    reason: str | None
    performed_by: str | None
    movement_date: datetime
    # Migración 018
    warehouse_name: str | None = None
    supplier_name: str | None = None
    section_name: str | None = None
    lot_expiry_date: date | None = None
