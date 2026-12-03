"""Schemas de catálogos de apoyo: secciones, unidades, bodegas, proveedores."""

from pydantic import BaseModel, ConfigDict


class LabSectionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    code: str | None
    is_active: bool


class MeasurementUnitRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    abbreviation: str


class WarehouseRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    location: str | None
    temperature_controlled: bool | None
    temperature_min: float | None
    temperature_max: float | None


class SupplierRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    nit: str | None
    business_name: str
    trade_name: str | None
    code: str
    contact_name: str | None
