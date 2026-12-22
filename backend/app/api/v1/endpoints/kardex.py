"""Kardex personal del bacteriólogo (registro diario de sus reactivos)."""

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_KARDEX, ROLES_KARDEX_LECTURA, ROLES_KARDEX_SUPERVISION, ROLES_KARDEX_VER_TODOS, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import KardexEntryCreate, ReasonIn
from app.services import kardex_service
from app.utils.dates import hoy_bogota

router = APIRouter()
kardex = require_roles(*ROLES_KARDEX)
lector = require_roles(*ROLES_KARDEX_LECTURA)  # la bodega consulta, no registra
supervisor = require_roles(*ROLES_KARDEX_VER_TODOS)


def _mes(year: int | None, month: int | None) -> tuple[int, int]:
    hoy = hoy_bogota()
    return year or hoy.year, month or hoy.month


@router.get("/my-entries")
async def my_entries(
    year: int | None = Query(None, ge=2000, le=2100),
    month: int | None = Query(None, ge=1, le=12),
    product_id: int | None = None,
    user_id: uuid.UUID | None = Query(None, description="Admin, coordinador o bodega (solo lectura): Kardex de otro bacteriólogo"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(lector),
):
    """Cuadrícula del mes (días 1–31 por reactivo) y lista de registros."""
    y, m = _mes(year, month)
    return await kardex_service.cuadricula_mensual(db, user, y, m, user_id, product_id)


@router.get("/export-condensado")
async def export_excel_condensado(
    year: int | None = Query(None, ge=2000, le=2100),
    month: int | None = Query(None, ge=1, le=12),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_KARDEX_SUPERVISION)),
):
    """Kardex Condensado por sección en Excel (admin, coordinador). Una hoja por sección,
    suma de registros de todos los bacteriólogos del mes."""
    y, m = _mes(year, month)
    content, archivo = await kardex_service.exportar_excel_condensado(db, user, y, m)
    return Response(content=content,
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{archivo}"'})


@router.get("/export")
async def export_excel(
    year: int | None = Query(None, ge=2000, le=2100),
    month: int | None = Query(None, ge=1, le=12),
    user_id: uuid.UUID | None = Query(None, description="Admin, coordinador o bodega (solo lectura): Kardex de otro bacteriólogo"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(lector),
):
    """Kardex del mes en Excel con el formato del laboratorio (AD-LAB-FOK-01)."""
    y, m = _mes(year, month)
    content, archivo = await kardex_service.exportar_excel(db, user, y, m, user_id)
    return Response(content=content,
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{archivo}"'})


@router.get("/products")
async def products(user_id: uuid.UUID | None = None, db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    """Reactivos que puede registrar (los de sus secciones asignadas)."""
    return await kardex_service.productos_kardex(db, user, user_id)


@router.get("/products/{product_id}/lots", dependencies=[Depends(lector)])
async def product_lots(product_id: int, db: AsyncSession = Depends(get_db)):
    return await kardex_service.lotes_producto(db, product_id)


@router.post("/entry", status_code=status.HTTP_201_CREATED)
async def create_entry(data: KardexEntryCreate, db: AsyncSession = Depends(get_db), user: User = Depends(kardex)):
    return await kardex_service.registrar(db, data, user)


@router.post("/entries/{entry_id}/void")
async def void_entry(entry_id: int, data: ReasonIn, db: AsyncSession = Depends(get_db), user: User = Depends(kardex)):
    """Anula un registro con motivo (no se borra: queda en el historial)."""
    return await kardex_service.anular(db, entry_id, data.reason, user)


@router.get("/bacteriologists", dependencies=[Depends(supervisor)])
async def bacteriologists(db: AsyncSession = Depends(get_db)):
    return await kardex_service.bacteriologos(db)


@router.get("/summary/{user_id}")
async def summary(
    user_id: uuid.UUID,
    year: int | None = Query(None, ge=2000, le=2100),
    month: int | None = Query(None, ge=1, le=12),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(supervisor),
):
    y, m = _mes(year, month)
    return await kardex_service.resumen_mensual(db, user, user_id, y, m)


@router.get("/reconciliation/{month}/{year}", dependencies=[Depends(supervisor)])
async def reconciliation(month: int, year: int, db: AsyncSession = Depends(get_db)):
    """Kardex de todos los bacteriólogos vs salidas de bodega del sistema."""
    return await kardex_service.conciliacion_kardex(db, year, month)
