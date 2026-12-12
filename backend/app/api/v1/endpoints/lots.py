"""Endpoints de gestión de lotes."""

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_EDITAR_PRODUCTO, ROLES_ENTRADA_LOTES, ROLES_VENCIMIENTO, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lot import LotCreate, LotDetail, LotRead, LotUpdate
from app.services import lot_service

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.get("/", response_model=list[LotRead])
async def list_lots(
    db: AsyncSession = Depends(get_db),
    product_id: int | None = None,
    include_expired: bool = False,
):
    """Lotes ordenados por FEFO. Por defecto solo los utilizables."""
    return await lot_service.listar_lotes(db, product_id, include_expired)


@router.post("/check-expiration")
async def check_expiration(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_VENCIMIENTO)),
):
    """Marcar como 'vencido' los lotes cuya fecha de vencimiento ya pasó."""
    ids = await lot_service.marcar_lotes_vencidos(db, user.id)
    return {"lotes_vencidos": len(ids), "lot_ids": ids}


@router.get("/{lot_id}", response_model=LotDetail)
async def get_lot(lot_id: int, db: AsyncSession = Depends(get_db)):
    """Detalle de un lote."""
    return await lot_service.obtener_lote(db, lot_id)


@router.patch("/{lot_id}", response_model=LotDetail)
async def update_lot(
    lot_id: int,
    data: LotUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_EDITAR_PRODUCTO)),
):
    """Edición rápida: proveedor, costo, factura y notas."""
    return await lot_service.actualizar_lote(db, lot_id, data, user.id)


@router.post("/", response_model=LotDetail, status_code=status.HTTP_201_CREATED)
async def create_lot(
    data: LotCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_ENTRADA_LOTES)),
):
    """Registrar un lote nuevo (genera el movimiento de entrada)."""
    return await lot_service.crear_lote(db, data, user.id)
