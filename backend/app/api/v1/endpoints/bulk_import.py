"""Carga masiva desde Excel: productos, procedimientos, recetas y stock inicial (vista previa + confirmación)."""

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_ESCRITURA_CATALOGO, ROLES_KARDEX_BODEGA_LEER, ROLES_MOVIMIENTOS, require_roles
from app.core.database import get_db
from app.models.user import User
from app.services import bulk_import_service
from app.services import kardex_draft_service
from app.utils import kardex_jair_parser
from app.services import kardex_jair_service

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


# ── Kardex de bodega (Jair) ───────────────────────────────────────────────────

bodeguero = require_roles(*ROLES_MOVIMIENTOS)
lector_bodega = require_roles(*ROLES_KARDEX_BODEGA_LEER)


@router.post("/warehouse-kardex")
async def warehouse_kardex(
    confirm: bool = Form(False),
    replace: bool = Form(False),
    period: str = Form(""),          # "AAAA-MM" opcional; anula lo detectado en el archivo
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(bodeguero),
):
    """Importa el Kardex mensual de bodega (AD-LAB-FOK-01) al sistema.

    - **confirm=false**: vista previa — muestra lotes y movimientos que se crearían.
    - **confirm=true**: ejecuta la importación.
    - **replace=true**: borra los movimientos KARDEX del mes antes de reimportar
      (útil para corregir un mes ya cargado).
    - **period**: "AAAA-MM" para forzar el período si el archivo no detecta mes/año.
    """
    content = await file.read()
    parsed = kardex_jair_parser.parsear(content)
    result = await kardex_jair_service.procesar(
        db=db,
        parsed=parsed,
        user_id=user.id,
        confirm=confirm,
        replace=replace,
        period_override=period or None,
    )
    if confirm:
        await db.commit()
    return result


# ── Kardex digital de bodega — borrador ──────────────────────────────────────

class DraftSaveInput(BaseModel):
    period: str
    rows: list[dict]


@router.get("/warehouse-kardex/draft")
async def get_draft(
    period: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(lector_bodega),
):
    """Devuelve el borrador del Kardex para el período dado (AAAA-MM).
    Si no existe, genera un esqueleto desde los lotes activos del sistema."""
    return await kardex_draft_service.obtener_borrador(db, period)


@router.put("/warehouse-kardex/draft")
async def save_draft(
    data: DraftSaveInput,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(bodeguero),
):
    """Guarda (upsert) el borrador del Kardex para el período dado."""
    return await kardex_draft_service.guardar_borrador(db, data.period, data.rows, user.id)


@router.post("/warehouse-kardex/draft-import")
async def import_draft(
    period: str,
    confirm: bool = False,
    replace: bool = False,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(bodeguero),
):
    """Importa al inventario el borrador guardado para el período.

    - **confirm=false**: vista previa sin modificar la BD.
    - **confirm=true**: ejecuta la importación.
    - **replace=true**: borra los movimientos KARDEX del mes antes de reimportar.
    """
    return await kardex_draft_service.importar_borrador(db, period, user.id, confirm, replace)


@router.get("/warehouse-kardex/export")
async def export_draft(
    period: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(lector_bodega),
):
    """Descarga el Kardex de bodega del período como Excel."""
    from fastapi.responses import Response
    content, filename = await kardex_draft_service.exportar_excel(db, period)
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
