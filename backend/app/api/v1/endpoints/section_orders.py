"""Pedido mensual por sección: el bacteriólogo lo arma, coordinación lo revisa y estadística lo
consolida en pedidos de compra en borrador (migración 016)."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ROLES_CONSOLIDAR_PEDIDO_SECCION, ROLES_PEDIDO_SECCION, ROLES_REVISAR_PEDIDO_SECCION, ROLES_VER_PEDIDO_SECCION,
    require_roles,
)
from app.api.v1.endpoints.reports import descargar
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import ReasonIn
from app.services import section_order_service

router = APIRouter()
lector = require_roles(*ROLES_VER_PEDIDO_SECCION)
autor = require_roles(*ROLES_PEDIDO_SECCION)
revisor = require_roles(*ROLES_REVISAR_PEDIDO_SECCION)
consolidador = require_roles(*ROLES_CONSOLIDAR_PEDIDO_SECCION)
Periodo = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")


class SectionOrderCreate(BaseModel):
    period: str = Periodo
    section_id: int
    notes: str | None = Field(default=None, max_length=1000)


class LineIn(BaseModel):
    product_id: int
    requested_quantity: float = Field(ge=0, le=100_000)
    notes: str | None = Field(default=None, max_length=500)


class SectionOrderUpdate(BaseModel):
    lines: list[LineIn] = Field(default_factory=list, max_length=500)
    notes: str | None = Field(default=None, max_length=1000)


class ReviewLineIn(BaseModel):
    item_id: int
    approved_quantity: float = Field(ge=0, le=100_000)


class ReviewIn(BaseModel):
    lines: list[ReviewLineIn] = Field(default_factory=list, max_length=500)
    review_notes: str | None = Field(default=None, max_length=1000)


class ConsolidateIn(BaseModel):
    order_ids: list[int] = Field(min_length=1, max_length=50)


@router.get("/")
async def list_orders(
    period: str | None = Query(None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    section_id: int | None = None,
    status: Literal["borrador", "enviado", "revisado", "consolidado", "cancelado"] | None = None,
    db: AsyncSession = Depends(get_db), user: User = Depends(lector),
):
    return await section_order_service.listar(db, user, period, section_id, status)


@router.get("/sections")
async def sections(db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    """Secciones con las que puede trabajar (el bacteriólogo, las suyas)."""
    return await section_order_service.secciones_disponibles(db, user)


@router.get("/sections/{section_id}/products")
async def section_products(section_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(autor)):
    return await section_order_service.productos_seccion(db, user, section_id)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create(data: SectionOrderCreate, db: AsyncSession = Depends(get_db), user: User = Depends(autor)):
    return await section_order_service.crear(db, user, data.period, data.section_id, data.notes)


@router.post("/consolidate")
async def consolidate(data: ConsolidateIn, db: AsyncSession = Depends(get_db), user: User = Depends(consolidador)):
    """Lo aprobado de los pedidos revisados → pedidos de compra en BORRADOR, uno por proveedor."""
    return await section_order_service.consolidar(db, user, data.order_ids)


@router.get("/{order_id}")
async def get_order(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    return await section_order_service.detalle(db, user, order_id)


@router.get("/{order_id}/download")
async def download(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    return await descargar(db, await section_order_service.reporte(db, user, order_id), user)


@router.put("/{order_id}")
async def update(order_id: int, data: SectionOrderUpdate, db: AsyncSession = Depends(get_db),
                 user: User = Depends(autor)):
    return await section_order_service.actualizar(
        db, user, order_id, [l.model_dump() for l in data.lines], data.notes)


@router.post("/{order_id}/submit")
async def submit(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(autor)):
    return await section_order_service.enviar(db, user, order_id)


@router.post("/{order_id}/review")
async def review(order_id: int, data: ReviewIn, db: AsyncSession = Depends(get_db), user: User = Depends(revisor)):
    return await section_order_service.revisar(db, user, order_id, [l.model_dump() for l in data.lines],
                                               data.review_notes)


@router.post("/{order_id}/return")
async def return_order(order_id: int, data: ReasonIn, db: AsyncSession = Depends(get_db),
                       user: User = Depends(revisor)):
    """Devuelve el pedido a borrador con el motivo (para que la sección lo corrija)."""
    return await section_order_service.devolver(db, user, order_id, data.reason)


@router.post("/{order_id}/cancel")
async def cancel(order_id: int, data: ReasonIn, db: AsyncSession = Depends(get_db), user: User = Depends(autor)):
    return await section_order_service.cancelar(db, user, order_id, data.reason)
