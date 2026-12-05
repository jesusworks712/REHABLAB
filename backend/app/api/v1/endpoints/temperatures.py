"""Registro de temperaturas de neveras y congeladores (migración 014)."""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_CORREGIR_TEMPERATURA, ROLES_TEMPERATURAS, ROLES_VER_INVENTARIO, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import TemperatureCorrection, TemperatureIn
from app.services import temperature_service as svc
from app.utils.dates import hoy_bogota

router = APIRouter(dependencies=[Depends(require_roles(*ROLES_VER_INVENTARIO))])
registrar = require_roles(*ROLES_TEMPERATURAS)
corregir = require_roles(*ROLES_CORREGIR_TEMPERATURA)


@router.get("/fridges")
async def fridges(db: AsyncSession = Depends(get_db)):
    """Bodegas con control de temperatura (activas) y su rango."""
    return await svc.neveras(db)


@router.get("/sheet")
async def sheet(
    year: int | None = Query(None, ge=2000, le=2100),
    month: int | None = Query(None, ge=1, le=12),
    db: AsyncSession = Depends(get_db),
):
    """Planilla del mes por nevera (días × 7 a. m. / 2 p. m.)."""
    hoy = hoy_bogota()
    return await svc.planilla(db, year or hoy.year, month or hoy.month)


@router.get("/today")
async def today(db: AsyncSession = Depends(get_db)):
    """Lecturas de hoy que faltan."""
    return await svc.hoy_pendientes(db)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_reading(data: TemperatureIn, db: AsyncSession = Depends(get_db), user: User = Depends(registrar)):
    return await svc.registrar(db, data, user.id)


@router.put("/{log_id}")
async def correct_reading(log_id: int, data: TemperatureCorrection, db: AsyncSession = Depends(get_db),
                          user: User = Depends(corregir)):
    return await svc.corregir(db, log_id, data, user.id)
