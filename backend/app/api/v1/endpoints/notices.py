"""Avisos de la bodega (migración 015): «se está acabando», «hace falta pedir», «llegó factura»."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_VER_AVISOS, ROLES_MOVIMIENTOS, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import NoticeAttend, NoticeCreate, NoticeEscalate
from app.services import notice_service as svc

router = APIRouter()
ver = require_roles(*ROLES_VER_AVISOS)
movimientos = require_roles(*ROLES_MOVIMIENTOS)


@router.get("/")
async def list_notices(
    box: Literal["recibidos", "enviados", "todos"] = "recibidos",
    status_: Literal["abierto", "atendido"] | None = Query(None, alias="status"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(ver),
):
    """Avisos recibidos (para el rol), enviados por el usuario o todos los visibles."""
    return await svc.listar(db, user, status_, box)


@router.get("/open-count")
async def open_count(db: AsyncSession = Depends(get_db), user: User = Depends(ver)):
    """Avisos abiertos para el rol (insignia del menú)."""
    return await svc.abiertos(db, user)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_notice(data: NoticeCreate, db: AsyncSession = Depends(get_db), user: User = Depends(ver)):
    """Enviar un aviso. El destino lo fija el tipo (por_agotarse → bodega; faltante → coordinación y estadística)."""
    return await svc.crear(db, data, user)


@router.post("/{notice_id}/attend")
async def attend(notice_id: int, data: NoticeAttend, db: AsyncSession = Depends(get_db), user: User = Depends(ver)):
    return await svc.atender(db, notice_id, data.response, user)


@router.post("/{notice_id}/escalate", status_code=status.HTTP_201_CREATED)
async def escalate(notice_id: int, data: NoticeEscalate, db: AsyncSession = Depends(get_db), user: User = Depends(ver)):
    """La bodega pasa el aviso del bacteriólogo a coordinación y estadística."""
    return await svc.escalar(db, notice_id, data.message, user)


class SendInvoiceRequest(BaseModel):
    invoice_id: int
    bacteriologo_id: uuid.UUID


@router.post("/send-invoice", status_code=status.HTTP_201_CREATED)
async def send_invoice_to_bacteriologist(
    data: SendInvoiceRequest, db: AsyncSession = Depends(get_db), user: User = Depends(movimientos),
):
    """Jair envía una factura a un bacteriólogo para que registre el ingreso en su Kardex."""
    return await svc.enviar_factura_a_bacteriologo(db, data.invoice_id, data.bacteriologo_id, user)
