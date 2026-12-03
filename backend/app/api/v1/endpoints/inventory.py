"""Endpoints de movimientos de inventario, stock y kardex."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_AJUSTES, ROLES_ENTRADA_LOTES, ROLES_MOVIMIENTOS, get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.common import Page
from app.schemas.inventory import KardexRow, MovementCreate, MovementResult, MovementType, StockRow
from app.services import inventory_service

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.get("/movements", response_model=Page[KardexRow])
async def list_movements(
    db: AsyncSession = Depends(get_db),
    product_id: int | None = None,
    movement_type: MovementType | None = None,
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
):
    """Movimientos de inventario (kardex) con filtros. Fechas en hora de Bogotá."""
    return await inventory_service.obtener_kardex(
        db, product_id, fecha_inicio, fecha_fin, movement_type, page, per_page
    )


@router.post("/movements", response_model=MovementResult, status_code=status.HTTP_201_CREATED)
async def create_movement(
    data: MovementCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Registrar entrada, salida (FEFO) o ajuste."""
    if data.movement_type.startswith("ajuste"):
        permitidos = ROLES_AJUSTES
    elif data.movement_type == "entrada":
        permitidos = ROLES_ENTRADA_LOTES
    else:
        permitidos = ROLES_MOVIMIENTOS
    if user.role not in permitidos:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Tu rol no tiene permiso para este movimiento")
    return await inventory_service.registrar_movimiento(db, data, user.id)


@router.get("/stock", response_model=list[StockRow])
async def current_stock(
    db: AsyncSession = Depends(get_db),
    product_id: int | None = None,
    warehouse_id: int | None = None,
):
    """Stock actual por producto (opcionalmente de una sola bodega)."""
    return await inventory_service.obtener_stock_actual(db, product_id, warehouse_id)


@router.get("/kardex/{product_id}", response_model=Page[KardexRow])
async def product_kardex(
    product_id: int,
    db: AsyncSession = Depends(get_db),
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
):
    """Kardex de un producto."""
    return await inventory_service.obtener_kardex(db, product_id, fecha_inicio, fecha_fin, None, page, per_page)


@router.post("/refresh-stock")
async def refresh_stock(db: AsyncSession = Depends(get_db)):
    """Refrescar la vista materializada de stock."""
    await inventory_service.refrescar_stock(db)
    return {"message": "Stock actualizado"}
