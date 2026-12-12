"""Endpoints de productos / insumos."""

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_EDITAR_PRODUCTO, ROLES_ELIMINAR, ROLES_ESCRITURA_CATALOGO, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.catalog import LabSectionRead
from app.schemas.common import Page
from app.schemas.product import ProductDetail, ProductListItem, ProductRead, ProductRecipeUsage, ProductWrite
from app.services import product_service

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.get("/", response_model=Page[ProductListItem])
async def list_products(
    db: AsyncSession = Depends(get_db),
    search: str | None = Query(None, max_length=100, description="Nombre, código interno o código de referencia"),
    section_id: int | None = None,
    is_active: bool = True,
    page: int = Query(1, ge=1),
    per_page: int = Query(25, ge=1, le=500),
):
    """Listar productos con búsqueda, filtro por sección y paginación."""
    return await product_service.listar_productos(db, search, section_id, page, per_page, is_active)


@router.get("/sections", response_model=list[LabSectionRead])
async def list_sections(db: AsyncSession = Depends(get_db)):
    """Listar secciones del laboratorio."""
    return await product_service.listar_secciones(db)


@router.get("/{product_id}", response_model=ProductDetail)
async def get_product(product_id: int, db: AsyncSession = Depends(get_db)):
    """Producto con sección, unidad y stock actual."""
    return await product_service.obtener_producto(db, product_id)


@router.get("/{product_id}/recipes", response_model=list[ProductRecipeUsage])
async def get_product_recipes(product_id: int, db: AsyncSession = Depends(get_db)):
    """Procedimientos CUPS que usan este producto en su receta."""
    return await product_service.listar_recetas_producto(db, product_id)


@router.post("/", response_model=ProductRead, status_code=status.HTTP_201_CREATED)
async def create_product(
    data: ProductWrite,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_ESCRITURA_CATALOGO)),
):
    """Crear un producto."""
    return await product_service.crear_producto(db, data, user.id)


@router.put("/{product_id}", response_model=ProductRead)
async def update_product(
    product_id: int,
    data: ProductWrite,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_EDITAR_PRODUCTO)),
):
    """Actualizar un producto."""
    return await product_service.actualizar_producto(db, product_id, data, user.id)


@router.delete("/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_product(
    product_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_ELIMINAR)),
):
    """Desactivar un producto (solo si no tiene lotes con existencias)."""
    await product_service.eliminar_producto(db, product_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
