"""Reportes gerenciales (pantalla y Excel): producción, rentabilidad por EPS,
comparativo mensual y consumo de insumos."""

from datetime import date
from typing import Literal

from pydantic import BaseModel

Semaforo = Literal["verde", "amarillo", "rojo"]


class ProductionRow(BaseModel):
    procedure_id: int
    cups_code: str
    procedure_name: str
    exams: int
    exams_without_rate: int
    total_cost: float
    total_revenue: float
    total_margin: float
    margin_percentage: float | None


class ProductionTotals(BaseModel):
    exams: int
    total_cost: float
    total_revenue: float
    total_margin: float
    margin_percentage: float | None


class ProductionReport(BaseModel):
    fecha_inicio: date
    fecha_fin: date
    rows: list[ProductionRow]
    totals: ProductionTotals


class EpsRow(BaseModel):
    contract_id: int
    entity_name: str
    contract_number: str | None
    exams: int
    total_revenue: float
    total_cost: float
    total_margin: float
    margin_percentage: float | None
    revenue_share: float  # % del ingreso total del periodo
    semaforo: Semaforo


class EpsReport(BaseModel):
    fecha_inicio: date
    fecha_fin: date
    rows: list[EpsRow]
    totals: ProductionTotals


class MonthRow(BaseModel):
    month: str  # YYYY-MM
    exams: int
    total_revenue: float
    total_cost: float
    total_margin: float
    margin_percentage: float | None
    change_points: float | None  # puntos de margen % frente al mes anterior seleccionado
    margin_drop_alert: bool


class MonthlyComparison(BaseModel):
    rows: list[MonthRow]
    alerts: list[str]


class SupplyRow(BaseModel):
    product_id: int
    product_name: str
    unit: str | None
    total_consumed: float
    total_cost: float
    current_stock: float
    useful_stock: float
    daily_average: float
    coverage_days: float | None  # stock útil ÷ consumo diario promedio
    low_coverage: bool


class SupplyConsumptionReport(BaseModel):
    fecha_inicio: date
    fecha_fin: date
    days: int
    coverage_threshold_days: int
    rows: list[SupplyRow]
    total_cost: float
