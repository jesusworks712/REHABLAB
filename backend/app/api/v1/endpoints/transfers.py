"""Traslados de lotes entre bodegas / secciones."""

from typing import Literal

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_MOVIMIENTOS, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import ReasonIn, TransferCreate
from app.services import transfer_service

router = APIRouter(dependencies=[Depends(get_current_user)])
movimientos = require_roles(*ROLES_MOVIMIENTOS)


@router.get("/")
async def list_transfers(
    status: Literal["pendiente", "confirmado", "rechazado"] | None = None, db: AsyncSession = Depends(get_db)
):
    return await transfer_service.listar(db, status)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def request_transfer(data: TransferCreate, db: AsyncSession = Depends(get_db), user: User = Depends(movimientos)):
    return await transfer_service.solicitar(db, data, user.id)


@router.post("/{transfer_id}/confirm")
async def confirm(transfer_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(movimientos)):
    return await transfer_service.confirmar(db, transfer_id, user.id)


@router.post("/{transfer_id}/reject")
async def reject(transfer_id: int, data: ReasonIn, db: AsyncSession = Depends(get_db), user: User = Depends(movimientos)):
    return await transfer_service.rechazar(db, transfer_id, data.reason, user.id)
