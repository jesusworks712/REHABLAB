"""Endpoints de procedimientos CUPS y recetas de consumo."""

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_COSTEO_ESCRITURA, ROLES_RECETAS, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.common import Page
from app.schemas.costing import (
    CostBreakdown,
    ProcedureDetail,
    ProcedureListItem,
    ProcedureRead,
    ProcedureWrite,
    RecipeCost,
    RecipeItemCreate,
    RecipeItemRead,
    RecipeItemUpdate,
)
from app.services import costing_service, procedure_service, recipe_service

router = APIRouter(dependencies=[Depends(get_current_user)])
editor = require_roles(*ROLES_COSTEO_ESCRITURA)
recipe_editor = require_roles(*ROLES_RECETAS)


@router.get("/", response_model=Page[ProcedureListItem])
async def list_procedures(
    db: AsyncSession = Depends(get_db),
    search: str | None = Query(None, max_length=100, description="Código CUPS o nombre"),
    section_id: int | None = None,
    include_inactive: bool = False,
    page: int = Query(1, ge=1),
    per_page: int = Query(25, ge=1, le=200),
):
    """Listar procedimientos con costo estimado y # de insumos."""
    return await procedure_service.listar_procedimientos(db, search, page, per_page, section_id, include_inactive)


@router.get("/{procedure_id}", response_model=ProcedureDetail)
async def get_procedure(procedure_id: int, db: AsyncSession = Depends(get_db)):
    """Procedimiento con su receta de consumo."""
    return await procedure_service.obtener_procedimiento(db, procedure_id)


@router.get("/{procedure_id}/cost", response_model=CostBreakdown)
async def get_procedure_cost(procedure_id: int, db: AsyncSession = Depends(get_db)):
    """Desglose del costo y comparación con tarifas pactadas."""
    return await costing_service.calcular_costo_total_procedimiento(db, procedure_id)


@router.post("/", response_model=ProcedureRead, status_code=status.HTTP_201_CREATED)
async def create_procedure(data: ProcedureWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await procedure_service.crear_procedimiento(db, data, user.id)


@router.put("/{procedure_id}", response_model=ProcedureRead)
async def update_procedure(
    procedure_id: int, data: ProcedureWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)
):
    return await procedure_service.actualizar_procedimiento(db, procedure_id, data, user.id)


# --- Receta ---

@router.get("/{procedure_id}/recipe", response_model=RecipeCost)
async def get_recipe(procedure_id: int, db: AsyncSession = Depends(get_db)):
    """Insumos de la receta con costo unitario y subtotal."""
    return await recipe_service.obtener_receta(db, procedure_id)


@router.post("/{procedure_id}/recipe", response_model=RecipeItemRead, status_code=status.HTTP_201_CREATED)
async def add_recipe_item(
    procedure_id: int, data: RecipeItemCreate, db: AsyncSession = Depends(get_db), user: User = Depends(recipe_editor)
):
    return await recipe_service.agregar_item_receta(db, procedure_id, data, user.id)


@router.put("/recipe-items/{item_id}", response_model=RecipeItemRead)
async def update_recipe_item(
    item_id: int, data: RecipeItemUpdate, db: AsyncSession = Depends(get_db), user: User = Depends(recipe_editor)
):
    return await recipe_service.actualizar_item_receta(db, item_id, data, user.id)


@router.delete("/recipe-items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_recipe_item(item_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(recipe_editor)):
    await recipe_service.eliminar_item_receta(db, item_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
