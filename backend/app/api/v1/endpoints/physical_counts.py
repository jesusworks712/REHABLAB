"""Conteo físico mensual de bodega, neveras y lo que tiene cada bacteriólogo: abrir, contar, finalizar y ajustar."""

import uuid
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_AJUSTAR_CONTEO, ROLES_CONTEO_FISICO, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import ReasonIn
from app.services import physical_count_service, kardex_draft_service
from app.models.product import Product

router = APIRouter(dependencies=[Depends(get_current_user)])
contador = require_roles(*ROLES_CONTEO_FISICO)
ajustador = require_roles(*ROLES_AJUSTAR_CONTEO)


class CountCreate(BaseModel):
    """Una bodega o nevera (`warehouse_id`) o lo que tiene un bacteriólogo (`holder_user_id`, migración 016)."""

    warehouse_id: int | None = None
    holder_user_id: uuid.UUID | None = None
    performed_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)


class CountEdit(BaseModel):
    performed_date: date | None = None
    notes: str | None = Field(default=None, max_length=1000)


class CountItemIn(BaseModel):
    id: int
    counted_quantity: float | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=1000)


class CountItemsIn(BaseModel):
    items: list[CountItemIn] = Field(min_length=1, max_length=2000)


@router.get("/")
async def list_counts(
    warehouse_id: int | None = None, status: Literal["en_proceso", "finalizado"] | None = None,
    db: AsyncSession = Depends(get_db),
):
    return await physical_count_service.listar(db, warehouse_id, status)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def open_count(data: CountCreate, db: AsyncSession = Depends(get_db), user: User = Depends(contador)):
    return await physical_count_service.crear(db, data.warehouse_id, data.performed_date, data.notes, user.id,
                                              data.holder_user_id)


@router.get("/{count_id}")
async def get_count(count_id: int, db: AsyncSession = Depends(get_db)):
    return await physical_count_service.obtener(db, count_id)


@router.patch("/{count_id}")
async def edit_count(count_id: int, data: CountEdit, db: AsyncSession = Depends(get_db), user: User = Depends(contador)):
    return await physical_count_service.editar(db, count_id, data.performed_date, data.notes, user.id)


@router.delete("/{count_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_count(count_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(contador)):
    await physical_count_service.eliminar(db, count_id, user.id)


@router.put("/{count_id}/items")
async def save_items(count_id: int, data: CountItemsIn, db: AsyncSession = Depends(get_db), user: User = Depends(contador)):
    return await physical_count_service.guardar(db, count_id, [i.model_dump() for i in data.items], user.id)


@router.post("/{count_id}/finish")
async def finish(count_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(contador)):
    return await physical_count_service.finalizar(db, count_id, user.id)


@router.post("/items/{item_id}/adjust")
async def adjust(item_id: int, data: ReasonIn, db: AsyncSession = Depends(get_db), user: User = Depends(ajustador)):
    return await physical_count_service.aplicar_ajuste(db, item_id, data.reason, user.id)


HOJAS_VALIDAS = {"DISPOSITIVOS MEDICOS", "INSUMOS", "REACTIVOS", "MEDICAMENTO"}


class AssignCategoryIn(BaseModel):
    sheet: str = Field(..., description="Hoja del Kardex: DISPOSITIVOS MEDICOS, INSUMOS, REACTIVOS o MEDICAMENTO")


@router.post("/items/{item_id}/assign-category")
async def assign_category(
    item_id: int,
    data: AssignCategoryIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(contador),
):
    """Asigna el producto del ítem a una categoría del Kardex de bodega y sincroniza el borrador."""
    from sqlalchemy import select
    from app.models.lab import PhysicalCountItem

    sheet = data.sheet.upper().strip()
    if sheet not in HOJAS_VALIDAS:
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail=f"Categoría inválida. Use: {', '.join(sorted(HOJAS_VALIDAS))}")

    item = (await db.execute(select(PhysicalCountItem).where(PhysicalCountItem.id == item_id))).scalar_one_or_none()
    if item is None:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Ítem no encontrado")

    # Actualiza generic_name del producto para fijar la hoja del Kardex
    product = await db.get(Product, item.product_id)
    if product:
        product.generic_name = sheet.title() if sheet != "DISPOSITIVOS MEDICOS" else "DISPOSITIVOS MEDICOS"
        # Guardamos el nombre de la hoja en uppercase para que _hoja_de_producto lo detecte
        product.generic_name = sheet
        await db.flush()

    # Re-sincroniza el Kardex de bodega del mes del conteo
    from app.models.lab import PhysicalCount
    conteo = await db.get(PhysicalCount, item.physical_inventory_id)
    if conteo and conteo.warehouse_id is not None and conteo.performed_date:
        period = conteo.performed_date.strftime("%Y-%m")
        result = await physical_count_service.obtener(db, conteo.id)
        await kardex_draft_service.sincronizar_desde_conteo(db, period, result["items"], user.id, count_name=conteo.name)
        await db.flush()

    return {"ok": True, "product_id": item.product_id, "sheet": sheet}

