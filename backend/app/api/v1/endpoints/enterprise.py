"""Informes de estadística de Enterprise (migraciones 009 y 010): importación, historial,
catálogo CUPS, PORTAFOLIO y plan de compras por examen."""

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ROLES_CONFIGURACION, ROLES_IMPORTAR_ENTERPRISE, ROLES_PRODUCCION, ROLES_VER_ESTADISTICA, ROLES_VER_PRODUCCION,
    require_roles,
)
from app.api.v1.endpoints.reports import descargar
from app.core.database import get_db
from app.models.user import User
from app.services import enterprise_service

router = APIRouter()
importador = require_roles(*ROLES_IMPORTAR_ENTERPRISE)
lector = require_roles(*ROLES_VER_PRODUCCION)
lector_estadistica = require_roles(*ROLES_VER_ESTADISTICA)
gestor = require_roles(*ROLES_PRODUCCION)  # anular importaciones: admin y coordinación
configurador = require_roles(*ROLES_CONFIGURACION)  # controles y revisión de CUPS
Periodo = Query(..., pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="Mes destino AAAA-MM")
Salida = Literal["json", "xlsx"]


class VoidIn(BaseModel):
    reason: str = Field(..., min_length=5, max_length=500)


class CupsUpdate(BaseModel):
    monthly_controls: int | None = Field(None, ge=0, le=100_000)
    section_id: int | None = None
    reviewed: bool | None = None
    name: str | None = Field(None, max_length=300)
    main_product_id: int | None = None  # null = automático


class ReviewIn(BaseModel):
    ids: list[int] = Field(..., min_length=1, max_length=1000)


@router.post("/upload")
async def upload(
    file: UploadFile = File(..., description="Informe de estadísticas exportado de Enterprise (.xlsx)"),
    confirm: bool = Form(False, description="false: solo vista previa; true: importar"),
    replace: bool = Form(False, description="Reemplazar la producción de los meses que ya tengan datos"),
    period: str | None = Form(None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$",
                              description="AAAA-MM: solo para hojas planas, que no traen fechas"),
    accept_mismatch: bool = Form(False, description="Importar aunque un área no cuadre con su «Total pruebas grupo»"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(importador),
):
    """Detecta el formato (por área, por laboratorio u hoja plana) y el período de cada hoja.
    Con `confirm=false` devuelve la vista previa por mes; con `confirm=true` importa todo en una transacción."""
    content = await file.read()
    periodo = (int(period[:4]), int(period[5:])) if period else None
    if not confirm:
        return await enterprise_service.vista_previa(db, content, file.filename or "", periodo)
    return await enterprise_service.importar(db, content, file.filename or "", user.id, replace,
                                             periodo, accept_mismatch)


@router.get("/imports", dependencies=[Depends(lector)])
async def imports(
    year: int | None = Query(None, ge=2000, le=2100),
    month: int | None = Query(None, ge=1, le=12),
    status: Literal["procesado", "anulado"] | None = None,
    db: AsyncSession = Depends(get_db),
):
    return await enterprise_service.listar_importaciones(db, year, month, status)


@router.get("/imports/{import_id}", dependencies=[Depends(lector)])
async def import_detail(import_id: int, db: AsyncSession = Depends(get_db)):
    return await enterprise_service.detalle_importacion(db, import_id)


@router.post("/imports/{import_id}/void")
async def void_import(import_id: int, data: VoidIn, db: AsyncSession = Depends(get_db), user: User = Depends(gestor)):
    """Anula (no borra) una importación: deja de contar en producción, estadística y plan de compras."""
    return await enterprise_service.anular_importacion(db, import_id, data.reason, user.id)


@router.get("/areas", dependencies=[Depends(lector)])
async def areas(db: AsyncSession = Depends(get_db)):
    return await enterprise_service.listar_areas(db)


@router.get("/cups", dependencies=[Depends(lector)])
async def cups(
    q: str | None = Query(None, max_length=100),
    section_id: int | None = None,
    needs_review: bool | None = None,
    db: AsyncSession = Depends(get_db),
):
    return await enterprise_service.listar_cups(db, q, section_id, needs_review)


@router.put("/cups/{procedure_id}")
async def update_cups(procedure_id: int, data: CupsUpdate, db: AsyncSession = Depends(get_db),
                      user: User = Depends(configurador)):
    """Controles por mes del examen, sección y marca de revisado."""
    return await enterprise_service.actualizar_cups(db, procedure_id, data.model_dump(exclude_unset=True), user.id)


@router.post("/cups/review")
async def review_cups(data: ReviewIn, db: AsyncSession = Depends(get_db), user: User = Depends(configurador)):
    return {"reviewed": await enterprise_service.marcar_revisados(db, data.ids, user.id)}


@router.get("/statistics/portafolio")
async def portafolio(
    period: str = Periodo,
    section_id: int | None = None,
    format: Salida = "json",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(lector_estadistica),
):
    data = await enterprise_service.portafolio(db, period, section_id)
    if format == "xlsx":
        plan = await enterprise_service.plan_compras(db, period, section_id)
        return await descargar(db, enterprise_service.reporte_portafolio(data, plan), user)
    return data


@router.get("/statistics/purchase-plan")
async def purchase_plan(
    period: str = Periodo,
    section_id: int | None = None,
    format: Salida = "json",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(lector_estadistica),
):
    data = await enterprise_service.plan_compras(db, period, section_id)
    if format == "xlsx":
        return await descargar(db, enterprise_service.reporte_plan(data), user)
    return data
