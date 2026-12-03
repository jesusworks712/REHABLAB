"""Períodos contables: cierre y reapertura mensual."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_PERIODOS, ROLES_REABRIR_PERIODO, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import ReasonIn
from app.services import period_service

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.get("/")
async def list_periods(db: AsyncSession = Depends(get_db)):
    return await period_service.listar(db)


@router.get("/current")
async def current(db: AsyncSession = Depends(get_db)):
    """Mes actual y si está abierto (indicador del encabezado)."""
    return await period_service.periodo_actual(db)


@router.post("/close/{year}/{month}")
async def close(year: int, month: int, db: AsyncSession = Depends(get_db), user: User = Depends(require_roles(*ROLES_PERIODOS))):
    return await period_service.cerrar(db, year, month, user.id)


@router.post("/reopen/{year}/{month}")
async def reopen(
    year: int, month: int, data: ReasonIn, db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_REABRIR_PERIODO)),
):
    return await period_service.reabrir(db, year, month, data.reason, user.id)
