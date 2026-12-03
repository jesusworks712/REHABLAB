"""Schemas de alertas."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

AlertType = Literal[
    "vencimiento_lote", "stock_minimo", "stock_maximo", "vencimiento_invima", "sin_movimiento", "vencimiento_contrato"
]
# info = baja, warning = media, high = alta, critical = crítica
AlertSeverity = Literal["info", "warning", "high", "critical"]
AlertStatus = Literal["activa", "leida", "resuelta", "ignorada"]


class AlertRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    alert_type: AlertType
    severity: AlertSeverity
    status: AlertStatus
    product_id: int | None
    lot_id: int | None
    contract_id: int | None = None
    product_name: str | None = None
    contract_name: str | None = None
    title: str
    message: str
    action_taken: str | None
    resolved_at: datetime | None
    created_at: datetime


class AlertResolve(BaseModel):
    notas: str = Field(min_length=3, max_length=2000)


class AlertGenerationResult(BaseModel):
    creadas: int
    actualizadas: int
    cerradas: int


class AlertSummary(BaseModel):
    """Alertas activas: total y conteo por tipo y severidad (badge del sidebar)."""

    total: int
    critical: int
    by_type: dict[str, int]
    by_severity: dict[str, int]
