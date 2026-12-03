"""Recetas de consumo: qué insumos y cuánto usa cada procedimiento CUPS."""

import uuid
from collections import defaultdict

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lot import Lot
from app.models.procedure import Procedure, ProcedureRecipe
from app.models.product import MeasurementUnit, Product
from app.schemas.costing import PriceSource, RecipeCost, RecipeItemCreate, RecipeItemRead, RecipeItemUpdate
from app.services.audit_service import registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.services.views import mv_current_stock


async def precios_unitarios(db: AsyncSession, product_ids: list[int]) -> dict[int, tuple[float, PriceSource]]:
    """Precio para estimar costos: promedio ponderado del stock actual o, si no hay
    stock, el costo del último lote recibido. Sin lotes nunca: 0 ('sin_precio')."""
    ids = list(set(product_ids))
    if not ids:
        return {}
    promedio = await db.execute(
        select(mv_current_stock.c.product_id, mv_current_stock.c.weighted_avg_cost).where(
            mv_current_stock.c.product_id.in_(ids), mv_current_stock.c.weighted_avg_cost > 0
        )
    )
    precios: dict[int, tuple[float, PriceSource]] = {pid: (float(c), "promedio") for pid, c in promedio.all()}

    faltan = [pid for pid in ids if pid not in precios]
    if faltan:
        ultimo = await db.execute(
            select(Lot.product_id, Lot.unit_cost)
            .where(Lot.product_id.in_(faltan))
            .distinct(Lot.product_id)
            .order_by(Lot.product_id, Lot.received_date.desc(), Lot.id.desc())
        )
        precios.update({pid: (float(c), "ultimo_lote") for pid, c in ultimo.all()})
    for pid in ids:
        precios.setdefault(pid, (0.0, "sin_precio"))
    return precios


async def _stock_utilizable(db: AsyncSession, product_ids: list[int]) -> dict[int, float]:
    """Stock que FEFO puede usar: lotes disponibles y no vencidos por fecha."""
    if not product_ids:
        return {}
    result = await db.execute(
        select(Lot.product_id, func.sum(Lot.current_quantity))
        .where(
            Lot.product_id.in_(product_ids),
            Lot.status == "disponible",
            Lot.expiry_date >= func.current_date(),
            Lot.current_quantity > 0,
        )
        .group_by(Lot.product_id)
    )
    return {pid: float(q) for pid, q in result.all()}


async def _get_procedure(db: AsyncSession, procedure_id: int) -> Procedure:
    procedure = await db.get(Procedure, procedure_id)
    if procedure is None:
        raise NotFoundError("Procedimiento no encontrado")
    return procedure


async def obtener_receta(db: AsyncSession, procedure_id: int) -> RecipeCost:
    """Insumos de la receta con su costo unitario estimado y subtotal."""
    await _get_procedure(db, procedure_id)
    rows = (
        await db.execute(
            select(ProcedureRecipe, Product.name, Product.internal_code, MeasurementUnit.abbreviation)
            .join(Product, Product.id == ProcedureRecipe.product_id)
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .where(ProcedureRecipe.procedure_id == procedure_id)
            .order_by(Product.name)
        )
    ).all()
    product_ids = [r.product_id for r, *_ in rows]
    precios = await precios_unitarios(db, product_ids)
    stock = await _stock_utilizable(db, product_ids)

    items = []
    for recipe, name, code, unit in rows:
        cost, source = precios[recipe.product_id]
        qty = float(recipe.quantity_per_test)
        items.append(
            RecipeItemRead(
                id=recipe.id,
                procedure_id=recipe.procedure_id,
                product_id=recipe.product_id,
                product_name=name,
                internal_code=code,
                unit_abbreviation=unit,
                quantity_per_test=qty,
                is_required=bool(recipe.is_required),
                notes=recipe.notes,
                unit_cost=cost,
                price_source=source,
                subtotal=qty * cost,
                available_stock=stock.get(recipe.product_id, 0.0),
            )
        )
    # Solo los insumos obligatorios entran al costo y se descuentan al registrar un examen
    direct = sum(i.subtotal for i in items if i.is_required)
    return RecipeCost(items=items, direct_cost=direct)


async def calcular_costo_receta(db: AsyncSession, procedure_id: int) -> float:
    """Costo de insumos directos con los precios actuales."""
    return (await obtener_receta(db, procedure_id)).direct_cost


async def costos_directos(db: AsyncSession, procedure_ids: list[int]) -> tuple[dict[int, float], dict[int, int]]:
    """Costo directo estimado e # de insumos de varios procedimientos (para listados)."""
    if not procedure_ids:
        return {}, {}
    rows = (
        await db.execute(
            select(
                ProcedureRecipe.procedure_id,
                ProcedureRecipe.product_id,
                ProcedureRecipe.quantity_per_test,
                ProcedureRecipe.is_required,
            ).where(ProcedureRecipe.procedure_id.in_(procedure_ids))
        )
    ).all()
    precios = await precios_unitarios(db, [r.product_id for r in rows])
    costos: dict[int, float] = defaultdict(float)
    conteo: dict[int, int] = defaultdict(int)
    for pid, product_id, qty, required in rows:
        conteo[pid] += 1
        if required:
            costos[pid] += float(qty) * precios[product_id][0]
    return dict(costos), dict(conteo)


async def _item_read(db: AsyncSession, item: ProcedureRecipe) -> RecipeItemRead:
    receta = await obtener_receta(db, item.procedure_id)
    return next(i for i in receta.items if i.id == item.id)


async def agregar_item_receta(
    db: AsyncSession, procedure_id: int, data: RecipeItemCreate, user_id: uuid.UUID | None
) -> RecipeItemRead:
    """Agrega un insumo a la receta. La cantidad va en la unidad de medida del producto."""
    await _get_procedure(db, procedure_id)
    product = await db.get(Product, data.product_id)
    if product is None or not product.is_active:
        raise BusinessRuleError("El producto no existe o está inactivo")

    duplicado = await db.execute(
        select(ProcedureRecipe.id).where(
            ProcedureRecipe.procedure_id == procedure_id, ProcedureRecipe.product_id == data.product_id
        )
    )
    if duplicado.first():
        raise ConflictError(f"{product.name} ya está en la receta. Edita su cantidad en lugar de agregarlo de nuevo.")

    item = ProcedureRecipe(
        procedure_id=procedure_id,
        product_id=data.product_id,
        quantity_per_test=data.quantity_per_test,
        unit_id=product.unit_id,
        is_required=data.is_required,
        notes=data.notes,
    )
    db.add(item)
    await db.flush()
    await registrar_auditoria(
        db,
        user_id=user_id,
        action="create",
        entity_type="procedure_recipe",
        entity_id=item.id,
        new_values={"procedure_id": procedure_id, **data.model_dump()},
    )
    return await _item_read(db, item)


async def actualizar_item_receta(
    db: AsyncSession, item_id: int, data: RecipeItemUpdate, user_id: uuid.UUID | None
) -> RecipeItemRead:
    item = await db.get(ProcedureRecipe, item_id)
    if item is None:
        raise NotFoundError("Insumo de receta no encontrado")
    old = {"quantity_per_test": float(item.quantity_per_test), "is_required": item.is_required, "notes": item.notes}
    item.quantity_per_test = data.quantity_per_test
    item.is_required = data.is_required
    item.notes = data.notes
    await db.flush()
    await registrar_auditoria(
        db,
        user_id=user_id,
        action="update",
        entity_type="procedure_recipe",
        entity_id=item_id,
        old_values=old,
        new_values=data.model_dump(),
    )
    return await _item_read(db, item)


async def eliminar_item_receta(db: AsyncSession, item_id: int, user_id: uuid.UUID | None) -> None:
    """Quita un insumo de la receta. Los exámenes ya registrados conservan su consumo."""
    item = await db.get(ProcedureRecipe, item_id)
    if item is None:
        raise NotFoundError("Insumo de receta no encontrado")
    await registrar_auditoria(
        db,
        user_id=user_id,
        action="delete",
        entity_type="procedure_recipe",
        entity_id=item_id,
        old_values={
            "procedure_id": item.procedure_id,
            "product_id": item.product_id,
            "quantity_per_test": float(item.quantity_per_test),
        },
    )
    await db.delete(item)
    await db.flush()
