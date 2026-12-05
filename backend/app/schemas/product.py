"""Schemas de productos / insumos."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.catalog import LabSectionRead, MeasurementUnitRead

InvimaStatus = Literal["vigente", "por_vencer", "vencido", "no_aplica"]
# Tipo para agrupar el Kardex como el formato del laboratorio (migración 015)
ProductType = Literal["reactivo", "reactivo_auxiliar", "control", "calibrador", "diluyente", "solucion_lavado", "insumo"]

_OPTIONAL_TEXT_FIELDS = (
    "internal_code",
    "skylab_code",
    "invima_registry",
    "generic_name",
    "brand",
    "presentation",
    "risk_class",
)


class ProductWrite(BaseModel):
    """Datos para crear o actualizar un producto."""

    name: str = Field(min_length=2, max_length=300)
    internal_code: str | None = Field(default=None, max_length=50)
    skylab_code: str | None = Field(default=None, max_length=50)
    generic_name: str | None = Field(default=None, max_length=300)
    brand: str | None = Field(default=None, max_length=100)
    presentation: str | None = Field(default=None, max_length=200)
    section_id: int
    unit_id: int
    stock_minimum: float = Field(default=0, ge=0)
    stock_maximum: float | None = Field(default=None, ge=0)
    # Rendimiento: cuántas unidades de medida trae cada presentación (catálogo maestro; no se
    # repite en cada compra). Lo usa la estadística para pedido.
    units_per_presentation: float = Field(default=1, gt=0, le=1_000_000)
    # Controles y validaciones por mes, en la unidad de medida del producto
    monthly_controls: float = Field(default=0, ge=0, le=1_000_000)
    invima_registry: str | None = Field(default=None, max_length=100)
    invima_expiry_date: date | None = None
    is_reagent: bool = False
    requires_refrigeration: bool = False
    product_type: ProductType | None = None
    risk_class: str | None = Field(default=None, max_length=10)
    storage_temperature_min: float | None = Field(default=None, ge=-90, le=60)
    storage_temperature_max: float | None = Field(default=None, ge=-90, le=60)

    @model_validator(mode="after")
    def _normalizar_y_validar(self) -> "ProductWrite":
        # Textos vacíos → None, para no chocar con el índice único de internal_code
        for field in _OPTIONAL_TEXT_FIELDS:
            value = getattr(self, field)
            if isinstance(value, str):
                setattr(self, field, value.strip() or None)
        self.name = self.name.strip()

        if self.stock_maximum is not None and self.stock_maximum < self.stock_minimum:
            raise ValueError("El stock máximo no puede ser menor que el stock mínimo")
        if (
            self.storage_temperature_min is not None
            and self.storage_temperature_max is not None
            and self.storage_temperature_min > self.storage_temperature_max
        ):
            raise ValueError("La temperatura mínima no puede ser mayor que la máxima")
        if self.invima_expiry_date is not None and not self.invima_registry:
            raise ValueError("Indica el registro INVIMA si registras su fecha de vencimiento")
        return self


class ProductStock(BaseModel):
    total_stock: float = 0
    active_lots: int = 0
    nearest_expiry: date | None = None
    weighted_avg_cost: float = 0
    useful_stock: float = 0  # sin lotes vencidos ni que vencen en < 30 días
    # Vencimiento de los LOTES (pérdida económica). El registro INVIMA va aparte (invima_status).
    nearest_lot_expiry: date | None = None  # incluye lotes vencidos aún sin descartar
    nearest_lot_number: str | None = None
    value_at_risk: float = 0  # lotes que vencen en los próximos 90 días
    expired_value: float = 0  # lotes ya vencidos con existencias: pérdida


class ProductRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    internal_code: str | None
    skylab_code: str | None
    name: str
    generic_name: str | None
    brand: str | None
    presentation: str | None
    section_id: int | None
    section: LabSectionRead | None
    unit_id: int | None
    unit: MeasurementUnitRead | None
    stock_minimum: float
    stock_maximum: float | None
    units_per_presentation: float | None = None
    monthly_controls: float = 0
    invima_registry: str | None
    invima_expiry_date: date | None
    invima_status: InvimaStatus
    is_reagent: bool
    requires_refrigeration: bool
    product_type: ProductType | None = None
    risk_class: str | None = None
    storage_temperature_min: float | None
    storage_temperature_max: float | None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class ProductListItem(ProductRead):
    total_stock: float = 0
    useful_stock: float = 0  # sin lotes vencidos ni que vencen en < 30 días: es el que se compara con el mínimo
    expired_lots: int = 0  # lotes vencidos con existencias
    expiring_lots_30d: int = 0  # lotes que vencen en menos de 30 días


class ProductDetail(ProductRead):
    stock: ProductStock


class ProductRecipeUsage(BaseModel):
    """Procedimiento CUPS cuya receta usa el producto."""

    recipe_id: int
    procedure_id: int
    cups_code: str
    procedure_name: str
    quantity_per_test: float
    unit_abbreviation: str | None
    is_required: bool
