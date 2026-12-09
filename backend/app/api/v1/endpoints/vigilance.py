"""Reactivovigilancia: eventos e incidentes con reactivos de diagnóstico in vitro (migración 016)."""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_REGISTRAR_VIGILANCIA, ROLES_VER_VIGILANCIA, require_roles
from app.api.v1.endpoints.reports import descargar
from app.core.database import get_db
from app.models.user import User
from app.services import vigilance_service
from app.services.exceptions import BusinessRuleError
from app.utils.dates import hoy_bogota

router = APIRouter()
lector = require_roles(*ROLES_VER_VIGILANCIA)
registrador = require_roles(*ROLES_REGISTRAR_VIGILANCIA)
Estado = Literal["abierto", "en_analisis", "reportado", "cerrado"]


class EventCreate(BaseModel):
    """Sin datos de pacientes: solo si el evento afectó resultados entregados."""

    event_date: date
    product_id: int | None = None
    product_name: str | None = Field(default=None, max_length=300)
    lot_id: int | None = None
    lot_number: str | None = Field(default=None, max_length=100)
    expiry_date: date | None = None
    invima_registry: str | None = Field(default=None, max_length=100)
    brand: str | None = Field(default=None, max_length=150)
    supplier_id: int | None = None
    section_id: int | None = None
    event_kind: Literal["incidente", "evento_adverso", "falla_calidad"]
    severity: Literal["no_serio", "serio"]
    description: str = Field(min_length=10, max_length=4000)
    affected_results: bool = False
    actions_taken: str | None = Field(default=None, max_length=4000)


class EventUpdate(BaseModel):
    status: Estado | None = None
    severity: Literal["no_serio", "serio"] | None = None
    analysis: str | None = Field(default=None, max_length=4000)
    actions_taken: str | None = Field(default=None, max_length=4000)
    reported_invima_at: date | None = None
    invima_reference: str | None = Field(default=None, max_length=100)
    reported_secretaria_at: date | None = None
    secretaria_reference: str | None = Field(default=None, max_length=100)


@router.get("/")
async def list_events(
    date_from: date | None = None, date_to: date | None = None, status: Estado | None = None,
    db: AsyncSession = Depends(get_db), user: User = Depends(lector),
):
    data = await vigilance_service.listar(db, date_from, date_to, status)
    return {**data, "can_manage": await vigilance_service.puede_gestionar(db, user)}


@router.get("/report")
async def report(
    date_from: date = Query(...), date_to: date = Query(...),
    db: AsyncSession = Depends(get_db), user: User = Depends(lector),
):
    """Excel del período (soporte del informe; dice «reporte en cero» si no hubo eventos)."""
    if date_from > date_to or date_to > hoy_bogota():
        raise BusinessRuleError("Revise las fechas: el período no puede terminar en el futuro")
    return await descargar(db, await vigilance_service.reporte(db, date_from, date_to), user)


@router.get("/{event_id}")
async def get_event(event_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    return await vigilance_service.detalle(db, event_id)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create(data: EventCreate, db: AsyncSession = Depends(get_db), user: User = Depends(registrador)):
    return await vigilance_service.crear(db, user, data.model_dump())


@router.put("/{event_id}")
async def update(event_id: int, data: EventUpdate, db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    """Gestión (análisis, reporte, estado): admin, coordinación o la responsable de reactivovigilancia."""
    return await vigilance_service.actualizar(db, user, event_id, data.model_dump(exclude_unset=True))
