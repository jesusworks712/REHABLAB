"""Carga masiva desde Excel: productos, procedimientos, recetas y stock inicial (vista previa + confirmación)."""

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_ESCRITURA_CATALOGO, require_roles
from app.core.database import get_db
from app.models.user import User
from app.services import bulk_import_service

router = APIRouter()
editor = require_roles(*ROLES_ESCRITURA_CATALOGO)
Tipo = Literal["products", "procedures", "recipes", "lots"]
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


async def _cargar(tipo: Tipo, confirm: bool, file: UploadFile, db: AsyncSession, user: User):
    content = await file.read()
    if confirm:
        return await bulk_import_service.importar(db, tipo, content, file.filename or "", user.id)
    return await bulk_import_service.analizar(db, tipo, content, file.filename or "")


@router.post("/products")
async def products(
    confirm: bool = Form(False), file: UploadFile = File(...), db: AsyncSession = Depends(get_db), user: User = Depends(editor)
):
    """confirm=false: vista previa; confirm=true: crea las filas nuevas y válidas."""
    return await _cargar("products", confirm, file, db, user)


@router.post("/procedures")
async def procedures(
    confirm: bool = Form(False), file: UploadFile = File(...), db: AsyncSession = Depends(get_db), user: User = Depends(editor)
):
    return await _cargar("procedures", confirm, file, db, user)


@router.post("/recipes")
async def recipes(
    confirm: bool = Form(False), file: UploadFile = File(...), db: AsyncSession = Depends(get_db), user: User = Depends(editor)
):
    return await _cargar("recipes", confirm, file, db, user)


@router.post("/lots")
async def lots(
    confirm: bool = Form(False), file: UploadFile = File(...), db: AsyncSession = Depends(get_db), user: User = Depends(editor)
):
    """Stock inicial: un lote por fila con su saldo; crea el lote y su movimiento de entrada."""
    return await _cargar("lots", confirm, file, db, user)


@router.get("/template/{tipo}", dependencies=[Depends(editor)])
async def template(tipo: Tipo):
    return Response(content=bulk_import_service.plantilla(tipo), media_type=XLSX,
                    headers={"Content-Disposition": f'attachment; filename="plantilla_{tipo}.xlsx"'})
