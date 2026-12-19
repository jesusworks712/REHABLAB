"""Registro de temperaturas de neveras y congeladores (migración 014)."""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_CORREGIR_TEMPERATURA, ROLES_TEMPERATURAS, ROLES_VER_TEMPERATURAS, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import SectionEnvironmentCorrection, SectionEnvironmentIn, TemperatureCorrection, TemperatureIn
from app.services import temperature_service as svc
from app.utils.dates import hoy_bogota

router = APIRouter(dependencies=[Depends(require_roles(*ROLES_VER_TEMPERATURAS))])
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


# ---------------------------------------------------------------------------
# Secciones del laboratorio — temperatura y humedad ambiente (migración 025)
# ---------------------------------------------------------------------------

@router.get("/sections")
async def sections(db: AsyncSession = Depends(get_db)):
    """Secciones con control de ambiente activado y su rango configurado."""
    return await svc.secciones_ambiente(db)


@router.get("/sections/sheet")
async def sections_sheet(
    year: int | None = Query(None, ge=2000, le=2100),
    month: int | None = Query(None, ge=1, le=12),
    db: AsyncSession = Depends(get_db),
):
    """Planilla mensual de secciones (días × turnos, temperatura y humedad)."""
    hoy = hoy_bogota()
    return await svc.planilla_secciones(db, year or hoy.year, month or hoy.month)


@router.get("/sections/today")
async def sections_today(db: AsyncSession = Depends(get_db)):
    """Lecturas de secciones que faltan hoy."""
    return await svc.hoy_pendientes_secciones(db)


@router.post("/sections", status_code=status.HTTP_201_CREATED)
async def create_section_reading(data: SectionEnvironmentIn, db: AsyncSession = Depends(get_db),
                                 user: User = Depends(registrar)):
    result = await svc.registrar_seccion(db, data, user.id)
    await db.commit()
    return result


@router.put("/sections/{log_id}")
async def correct_section_reading(log_id: int, data: SectionEnvironmentCorrection,
                                   db: AsyncSession = Depends(get_db), user: User = Depends(corregir)):
    result = await svc.corregir_seccion(db, log_id, data, user.id)
    await db.commit()
    return result
