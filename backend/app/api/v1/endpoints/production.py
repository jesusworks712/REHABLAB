"""Producción del laboratorio (Cubo de Enterprise) y estadística para pedido."""

from io import BytesIO

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from openpyxl import Workbook
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ROLES_CALCULAR_ESTADISTICA, ROLES_PRODUCCION, ROLES_VER_ESTADISTICA, ROLES_VER_PRODUCCION, require_roles,
)
from app.core.database import get_db
from app.models.user import User
from app.services import production_service

router = APIRouter()
lector = require_roles(*ROLES_VER_PRODUCCION)
lector_estadistica = require_roles(*ROLES_VER_ESTADISTICA)
editor = require_roles(*ROLES_PRODUCCION)
calculador = require_roles(*ROLES_CALCULAR_ESTADISTICA)
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.post("/import/preview")
async def import_preview(
    year: int = Form(..., ge=2000, le=2100),
    month: int = Form(..., ge=1, le=12),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editor),
):
    """Lee el archivo y muestra columnas detectadas, registros, CUPS no reconocidos y excluidos."""
    return await production_service.vista_previa(db, await file.read(), file.filename or "", year, month)


@router.post("/import")
async def import_production(
    year: int = Form(..., ge=2000, le=2100),
    month: int = Form(..., ge=1, le=12),
    replace: bool = Form(False),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editor),
):
    return await production_service.importar(db, await file.read(), file.filename or "", year, month, user.id, replace)


@router.get("/imports", dependencies=[Depends(lector)])
async def imports(db: AsyncSession = Depends(get_db)):
    return await production_service.listar_importaciones(db)


@router.get("/summary/{year}/{month}", dependencies=[Depends(lector)])
async def summary(year: int, month: int, db: AsyncSession = Depends(get_db)):
    return await production_service.resumen(db, year, month)


@router.get("/trend", dependencies=[Depends(lector)])
async def trend(months: int = Query(6, ge=1, le=24), db: AsyncSession = Depends(get_db)):
    return await production_service.tendencia(db, months)


@router.get("/statistics", dependencies=[Depends(lector_estadistica)])
async def statistics(period: str = Query(..., pattern=r"^\d{4}-(0[1-9]|1[0-2])$"), db: AsyncSession = Depends(get_db)):
    """Estadística para el pedido del mes `period` (AAAA-MM)."""
    return await production_service.obtener_estadistica(db, period)


@router.post("/calculate-statistics/{year}/{month}")
async def calculate(year: int, month: int, db: AsyncSession = Depends(get_db), user: User = Depends(calculador)):
    """Recalcula la estadística para el pedido de ese mes con los meses base anteriores (parámetro pedido_meses_base)."""
    return await production_service.calcular_estadistica(db, f"{year}-{month:02d}", user.id)


@router.get("/template", dependencies=[Depends(lector)])
async def template():
    """Plantilla de ejemplo con las columnas que se reconocen del Cubo."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Produccion"
    ws.append(["Código Prueba", "Prueba", "Cliente", "Sede", "Tarifa", "Estado de la muestra", "Fecha", "Orden", "Cantidad"])
    ws.append(["902210", "Hemograma IV", "NUEVA EPS", "Principal", 15000, "Validado", "15/11/2026", "OR-1001", 1])
    buf = BytesIO()
    wb.save(buf)
    return Response(content=buf.getvalue(), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="plantilla_produccion.xlsx"'})
