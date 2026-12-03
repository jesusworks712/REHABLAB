"""Schemas de contratos con EPS/aseguradoras y tarifas pactadas."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator

ContractStatus = Literal["activo", "suspendido", "vencido", "terminado"]


class ContractWrite(BaseModel):
    entity_name: str = Field(min_length=2, max_length=200)
    entity_nit: str | None = Field(default=None, max_length=20, pattern=r"^[0-9.\- ]*$")
    contract_number: str | None = Field(default=None, max_length=100)
    start_date: date
    end_date: date | None = None
    status: ContractStatus = "activo"
    contact_name: str | None = Field(default=None, max_length=200)
    contact_phone: str | None = Field(default=None, max_length=50)
    contact_email: EmailStr | None = None
    notes: str | None = None

    @model_validator(mode="after")
    def _validar(self) -> "ContractWrite":
        self.entity_name = self.entity_name.strip()
        for field in ("entity_nit", "contract_number", "contact_name", "contact_phone", "notes"):
            value = getattr(self, field)
            if isinstance(value, str):
                setattr(self, field, value.strip() or None)
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("La fecha de fin no puede ser anterior a la de inicio")
        return self


class ContractRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    entity_name: str
    entity_nit: str | None
    contract_number: str | None
    start_date: date
    end_date: date | None
    status: ContractStatus
    contact_name: str | None
    contact_phone: str | None
    contact_email: str | None
    notes: str | None
    created_at: datetime


class ContractListItem(ContractRead):
    rates_count: int
    exams_count: int
    # Margen real (Σ margen ÷ Σ tarifa de los exámenes registrados); None sin exámenes con tarifa
    margin_percentage: float | None


class RateCreate(BaseModel):
    procedure_id: int
    agreed_rate: float = Field(gt=0)
    effective_from: date | None = None
    notes: str | None = Field(default=None, max_length=300)


class RateUpdate(BaseModel):
    agreed_rate: float = Field(gt=0)
    notes: str | None = Field(default=None, max_length=300)


class RateRead(BaseModel):
    id: int
    contract_id: int
    procedure_id: int
    cups_code: str
    procedure_name: str
    agreed_rate: float
    effective_from: date
    effective_to: date | None
    notes: str | None
    # Comparación con el costo estimado ACTUAL del procedimiento (Fase 2)
    current_cost: float
    # None para roles sin acceso a información financiera
    margin: float | None
    margin_percentage: float | None


class ContractDetail(ContractRead):
    rates: list[RateRead]
