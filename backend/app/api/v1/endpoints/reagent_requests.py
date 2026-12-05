"""Solicitudes de reactivos e insumos del bacteriólogo a la bodega (migración 014)."""

from typing import Literal

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_ENTREGAR_REACTIVOS, ROLES_SOLICITAR_REACTIVOS, ROLES_VER_SOLICITUDES, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import DeliverIn, ReasonIn, RequestCreate
from app.services import reagent_request_service as svc

router = APIRouter()
ver = require_roles(*ROLES_VER_SOLICITUDES)
solicitar = require_roles(*ROLES_SOLICITAR_REACTIVOS)
entregar = require_roles(*ROLES_ENTREGAR_REACTIVOS)


@router.get("/")
async def list_requests(
    status: Literal["pendiente", "entregada", "rechazada", "cancelada"] | None = None,
    mine: bool = False,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(ver),
):
    """Solicitudes (el bacteriólogo solo ve las suyas; `mine=true` para cualquiera)."""
    return await svc.listar(db, user, status, mine)


@router.get("/pending-count")
async def pending_count(db: AsyncSession = Depends(get_db), user: User = Depends(ver)):
    return await svc.pendientes(db, user)


@router.get("/{request_id}")
async def get_request(request_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(ver)):
    """Detalle; si está pendiente y quien consulta entrega, trae los lotes sugeridos (FEFO)."""
    return await svc.obtener(db, request_id, user)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_request(data: RequestCreate, db: AsyncSession = Depends(get_db), user: User = Depends(solicitar)):
    return await svc.crear(db, data, user)


@router.post("/{request_id}/cancel")
async def cancel_request(request_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(solicitar)):
    return await svc.cancelar(db, request_id, user)


@router.post("/{request_id}/deliver")
async def deliver_request(request_id: int, data: DeliverIn, db: AsyncSession = Depends(get_db),
                          user: User = Depends(entregar)):
    return await svc.entregar(db, request_id, data, user)


@router.post("/{request_id}/reject")
async def reject_request(request_id: int, data: ReasonIn, db: AsyncSession = Depends(get_db),
                         user: User = Depends(entregar)):
    return await svc.rechazar(db, request_id, data.reason, user)
