"""Schemas de la Fase 2: procedimientos CUPS, recetas, costos indirectos y exámenes."""

from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.catalog import LabSectionRead
from app.utils.dates import LAB_TZ, ahora_utc, hoy_bogota

OverheadCategory = Literal[
    "mano_de_obra", "servicios_publicos", "depreciacion_equipos", "mantenimiento", "administrativos"
]
# De dónde salió el precio unitario usado en la estimación
PriceSource = Literal["promedio", "ultimo_lote", "sin_precio"]


# --- Procedimientos ---

class ProcedureWrite(BaseModel):
    cups_code: str = Field(min_length=3, max_length=20)
    name: str = Field(min_length=3, max_length=300)
    description: str | None = None
    section_id: int
    estimated_minutes: int | None = Field(default=None, ge=1, le=1440)
    requires_specialist: bool = False
    is_active: bool = True

    @model_validator(mode="after")
    def _normalizar(self) -> "ProcedureWrite":
        self.cups_code = self.cups_code.strip().upper()
        self.name = self.name.strip()
        if self.description is not None:
            self.description = self.description.strip() or None
        return self


class ProcedureRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    cups_code: str
    name: str
    description: str | None
    section_id: int | None
    section: LabSectionRead | None
    estimated_minutes: int | None
    requires_specialist: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime


class ProcedureListItem(ProcedureRead):
    recipe_items: int
    estimated_cost: float


# --- Recetas ---

class RecipeItemCreate(BaseModel):
    product_id: int
    quantity_per_test: float = Field(gt=0)
    is_required: bool = True
    notes: str | None = Field(default=None, max_length=300)


class RecipeItemUpdate(BaseModel):
    quantity_per_test: float = Field(gt=0)
    is_required: bool = True
    notes: str | None = Field(default=None, max_length=300)


class RecipeItemRead(BaseModel):
    id: int
    procedure_id: int
    product_id: int
    product_name: str
    internal_code: str | None
    unit_abbreviation: str | None
    quantity_per_test: float
    is_required: bool
    notes: str | None
    unit_cost: float
    price_source: PriceSource
    subtotal: float
    available_stock: float


class RecipeCost(BaseModel):
    items: list[RecipeItemRead]
    direct_cost: float


class ProcedureDetail(ProcedureRead):
    recipe: RecipeCost


# --- Costos indirectos ---

class OverheadWrite(BaseModel):
    name: str = Field(min_length=3, max_length=200)
    category: OverheadCategory
    monthly_amount: float = Field(gt=0)
    description: str | None = None
    position: str | None = Field(default=None, max_length=100)
    monthly_hours: float | None = Field(default=None, gt=0, le=744)
    effective_from: date | None = None
    effective_to: date | None = None

    @model_validator(mode="after")
    def _validar(self) -> "OverheadWrite":
        self.name = self.name.strip()
        if self.category == "mano_de_obra" and not self.monthly_hours:
            raise ValueError("Para mano de obra indica las horas laboradas al mes")
        if self.effective_from and self.effective_to and self.effective_to < self.effective_from:
            raise ValueError("La fecha final de vigencia no puede ser anterior a la inicial")
        return self


class OverheadRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    category: OverheadCategory
    cost_type: str
    monthly_amount: float
    description: str | None
    position: str | None
    monthly_hours: float | None
    hourly_rate: float | None
    allocation_method: str
    is_active: bool
    effective_from: date
    effective_to: date | None


class CostingSettings(BaseModel):
    """Exámenes estimados por mes: base para repartir los costos indirectos."""

    monthly_exam_volume: int | None = Field(default=None, ge=1, le=10_000_000)


# --- Desglose de costo ---

class ContractRateComparison(BaseModel):
    contract_id: int
    entity_name: str
    agreed_rate: float
    margin: float
    margin_percentage: float


class CostBreakdown(BaseModel):
    procedure_id: int
    direct_cost: float
    labor_cost: float
    overhead_cost: float
    total_cost: float
    labor_rate_per_minute: float | None
    overhead_per_exam: float | None
    monthly_exam_volume: int | None
    rates: list[ContractRateComparison]
    warnings: list[str]


# --- Exámenes realizados ---

class ExamCreate(BaseModel):
    procedure_id: int
    contract_id: int | None = None
    patient_identifier: str | None = Field(default=None, max_length=50)
    notes: str | None = Field(default=None, max_length=1000)


class ExamConsumption(BaseModel):
    product_id: int
    product_name: str
    lot_id: int
    lot_number: str
    quantity_consumed: float
    unit_cost: float
    total_cost: float


class ExamRead(BaseModel):
    id: int
    procedure_id: int
    cups_code: str
    procedure_name: str
    contract_id: int | None
    entity_name: str | None
    patient_identifier: str | None
    performed_at: datetime
    performed_by: str | None
    direct_material_cost: float
    labor_cost: float
    overhead_cost: float
    total_cost: float
    agreed_rate: float | None
    margin: float | None
    margin_percentage: float | None
    notes: str | None


class ExamDetail(ExamRead):
    consumption: list[ExamConsumption]


# --- Registro de exámenes (/procedure-logs) ---

def _fecha_realizacion(value):
    """Acepta fecha y hora, o solo fecha (`2026-12-02`): hoy → ahora; otro día → 12:00.
    Sin zona horaria se interpreta como hora de Colombia."""

    if value in (None, ""):
        return None
    if isinstance(value, str) and len(value) == 10:
        value = date.fromisoformat(value)
    if isinstance(value, date) and not isinstance(value, datetime):
        return ahora_utc() if value == hoy_bogota() else datetime.combine(value, time(12), LAB_TZ)
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if isinstance(value, datetime) and value.tzinfo is None:
        value = value.replace(tzinfo=LAB_TZ)
    return value


class ProcedureLogCreate(BaseModel):
    procedure_id: int
    contract_id: int
    # Identificación del paciente (opcional; se guarda en procedure_logs.patient_identifier)
    patient_id: str | None = Field(default=None, max_length=50)
    quantity: int = Field(default=1, ge=1, le=50)
    performed_at: datetime | None = None
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("performed_at", mode="before")
    @classmethod
    def _parse_fecha(cls, v):
        return _fecha_realizacion(v)


class ProcedureLogBatchCreate(ProcedureLogCreate):
    quantity: int = Field(ge=1, le=200)


class ExamPreviewRequest(BaseModel):
    procedure_id: int
    contract_id: int | None = None
    quantity: int = Field(default=1, ge=1, le=200)
    performed_at: datetime | None = None

    @field_validator("performed_at", mode="before")
    @classmethod
    def _parse_fecha(cls, v):
        return _fecha_realizacion(v)


class ExamPreviewItem(BaseModel):
    product_id: int
    product_name: str
    unit_abbreviation: str | None
    quantity_per_test: float
    quantity_needed: float
    available_stock: float
    unit_cost: float | None
    sufficient: bool


class ExamPreview(BaseModel):
    procedure_id: int
    cups_code: str
    procedure_name: str
    contract_id: int | None
    entity_name: str | None
    quantity: int
    items: list[ExamPreviewItem]
    estimated_cost_per_exam: float
    estimated_total_cost: float
    # Financieros: None para roles sin acceso a márgenes
    agreed_rate: float | None
    total_rate: float | None
    estimated_margin: float | None
    estimated_margin_percentage: float | None
    can_register: bool
    warnings: list[str]


class ExamLotUsage(ExamConsumption):
    exams: int  # en cuántos exámenes de la tanda se usó este lote


class ExamBatchResult(BaseModel):
    count: int
    exams: list[ExamRead]
    direct_material_cost: float
    total_cost: float
    total_rate: float | None
    total_margin: float | None
    margin_percentage: float | None
    consumption: list[ExamLotUsage]
    stock_alerts: list[str]
