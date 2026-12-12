"""Lógica de negocio del catálogo de productos / insumos."""

import uuid
from datetime import date, timedelta

from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.lot import Lot
from app.models.procedure import Procedure, ProcedureRecipe
from app.models.product import LabSection, MeasurementUnit, Product
from app.schemas.common import Page
from app.schemas.product import (
    InvimaStatus,
    ProductDetail,
    ProductListItem,
    ProductRead,
    ProductRecipeUsage,
    ProductStock,
    ProductWrite,
)
from app.services import inventory_service, lot_service
from app.services.audit_service import registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.services.views import mv_current_stock
from app.utils.dates import hoy_bogota

# Días antes del vencimiento del registro INVIMA en que pasa a "por_vencer"
INVIMA_DIAS_POR_VENCER = 90


def _escape_like(term: str) -> str:
    """Escapa comodines de LIKE para que la búsqueda sea literal."""
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def calcular_estado_invima(registry: str | None, expiry: date | None, hoy: date | None = None) -> InvimaStatus:
    """Deriva el estado INVIMA a partir del registro y su fecha de vencimiento."""
    if not registry:
        return "no_aplica"
    if expiry is None:
        return "vigente"
    hoy = hoy or hoy_bogota()
    if expiry < hoy:
        return "vencido"
    if expiry <= hoy + timedelta(days=INVIMA_DIAS_POR_VENCER):
        return "por_vencer"
    return "vigente"


async def _get_product_or_404(db: AsyncSession, product_id: int) -> Product:
    result = await db.execute(
        select(Product)
        .where(Product.id == product_id)
        .options(selectinload(Product.section), selectinload(Product.unit))
        # Releer siempre de la BD: los triggers cambian updated_at y la
        # sección puede haber cambiado en esta misma transacción.
        .execution_options(populate_existing=True)
    )
    product = result.scalar_one_or_none()
    if product is None:
        raise NotFoundError("Producto no encontrado")
    return product


async def _validar_unicidad(db: AsyncSession, data: ProductWrite, exclude_id: int | None = None) -> None:
    """Evita duplicados por código de referencia (entre activos) y por código interno."""
    if data.skylab_code:
        query = select(Product.id).where(
            func.lower(Product.skylab_code) == data.skylab_code.lower(),
            Product.is_active.is_(True),
        )
        if exclude_id is not None:
            query = query.where(Product.id != exclude_id)
        if (await db.execute(query)).first():
            raise ConflictError(f"Ya existe un producto con el código de referencia {data.skylab_code}")

    if data.internal_code:
        query = select(Product.id).where(func.lower(Product.internal_code) == data.internal_code.lower())
        if exclude_id is not None:
            query = query.where(Product.id != exclude_id)
        if (await db.execute(query)).first():
            raise ConflictError(f"Ya existe un producto con el código interno {data.internal_code}")


async def _validar_referencias(db: AsyncSession, data: ProductWrite) -> None:
    if await db.get(LabSection, data.section_id) is None:
        raise BusinessRuleError("La sección seleccionada no existe")
    if await db.get(MeasurementUnit, data.unit_id) is None:
        raise BusinessRuleError("La unidad de medida seleccionada no existe")


async def listar_productos(
    db: AsyncSession,
    search: str | None = None,
    section_id: int | None = None,
    page: int = 1,
    per_page: int = 25,
    is_active: bool = True,
) -> Page[ProductListItem]:
    """Lista productos con búsqueda por nombre, código interno o código de referencia."""
    filters = [Product.is_active.is_(is_active)]
    if section_id:
        filters.append(Product.section_id == section_id)
    if search and search.strip():
        pattern = f"%{_escape_like(search.strip())}%"
        filters.append(
            or_(
                Product.name.ilike(pattern, escape="\\"),
                Product.internal_code.ilike(pattern, escape="\\"),
                Product.skylab_code.ilike(pattern, escape="\\"),
            )
        )

    total = (await db.execute(select(func.count(Product.id)).where(*filters))).scalar_one()

    # Estado de vencimiento de los lotes (no del INVIMA): vencidos y por vencer en < 30 días
    hoy = hoy_bogota()
    vencido = lot_service.lote_vencido(hoy)
    estado_lotes = (
        select(
            Lot.product_id,
            func.count().filter(vencido).label("expired_lots"),
            func.count()
            .filter(~vencido, Lot.expiry_date < hoy + timedelta(days=lot_service.DIAS_POR_VENCER))
            .label("expiring_lots_30d"),
        )
        .where(*lot_service.con_existencias())
        .group_by(Lot.product_id)
        .subquery()
    )

    existencias = lot_service.existencias_por_producto(hoy)

    query = (
        select(
            Product,
            func.coalesce(mv_current_stock.c.total_stock, 0),
            func.coalesce(existencias.c.useful, 0),
            func.coalesce(estado_lotes.c.expired_lots, 0),
            func.coalesce(estado_lotes.c.expiring_lots_30d, 0),
        )
        .outerjoin(mv_current_stock, mv_current_stock.c.product_id == Product.id)
        .outerjoin(existencias, existencias.c.product_id == Product.id)
        .outerjoin(estado_lotes, estado_lotes.c.product_id == Product.id)
        .where(*filters)
        .options(selectinload(Product.section), selectinload(Product.unit))
        .order_by(Product.name.asc())
        .offset((page - 1) * per_page)
        .limit(per_page)
    )
    rows = (await db.execute(query)).all()
    items = [
        ProductListItem.model_validate(
            {
                **ProductRead.model_validate(p).model_dump(),
                "total_stock": stock,
                "useful_stock": util,
                "expired_lots": vencidos,
                "expiring_lots_30d": por_vencer,
            }
        )
        for p, stock, util, vencidos, por_vencer in rows
    ]
    return Page[ProductListItem].build(items, total, page, per_page)


async def obtener_producto(db: AsyncSession, product_id: int) -> ProductDetail:
    """Producto con su sección, unidad de medida y stock actual."""
    product = await _get_product_or_404(db, product_id)
    stock_row = (
        await db.execute(select(mv_current_stock).where(mv_current_stock.c.product_id == product_id))
    ).mappings().first()

    stock = (
        ProductStock(
            total_stock=stock_row["total_stock"] or 0,
            active_lots=stock_row["active_lots"] or 0,
            nearest_expiry=stock_row["nearest_expiry"],
            weighted_avg_cost=stock_row["weighted_avg_cost"] or 0,
        )
        if stock_row
        else ProductStock()
    )

    # Lotes con existencias (incluidos los vencidos sin descartar), el más próximo a vencer primero
    hoy = hoy_bogota()
    lotes = (
        await db.execute(
            select(Lot.lot_number, Lot.expiry_date, Lot.current_quantity, Lot.unit_cost, Lot.status)
            .where(Lot.product_id == product_id, *lot_service.con_existencias())
            .order_by(Lot.expiry_date.asc(), Lot.id.asc())
        )
    ).all()
    if lotes:
        stock.nearest_lot_number, stock.nearest_lot_expiry = lotes[0].lot_number, lotes[0].expiry_date
    limite = hoy + timedelta(days=lot_service.DIAS_EN_RIESGO)
    corte_util = hoy + timedelta(days=lot_service.DIAS_POR_VENCER)
    for lote in lotes:
        valor = float(lote.current_quantity) * float(lote.unit_cost)
        if lote.status == "disponible" and lote.expiry_date >= corte_util:
            stock.useful_stock += float(lote.current_quantity)
        if lote.status == "vencido" or lote.expiry_date < hoy:
            stock.expired_value += valor
        elif lote.expiry_date <= limite:
            stock.value_at_risk += valor
    return ProductDetail.model_validate({**ProductRead.model_validate(product).model_dump(), "stock": stock})


async def crear_producto(db: AsyncSession, data: ProductWrite, user_id: uuid.UUID | None) -> ProductRead:
    """Crea un producto validando duplicados y referencias."""
    await _validar_referencias(db, data)
    await _validar_unicidad(db, data)

    values = data.model_dump()
    product = Product(
        **values,
        invima_status=calcular_estado_invima(data.invima_registry, data.invima_expiry_date),
    )
    db.add(product)
    await db.flush()

    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="product", entity_id=product.id, new_values=values
    )
    # El producto nuevo debe aparecer en mv_current_stock (stock 0)
    await inventory_service.refrescar_stock(db)
    return ProductRead.model_validate(await _get_product_or_404(db, product.id))


async def actualizar_producto(
    db: AsyncSession, product_id: int, data: ProductWrite, user_id: uuid.UUID | None
) -> ProductRead:
    """Actualiza un producto existente."""
    product = await _get_product_or_404(db, product_id)
    await _validar_referencias(db, data)
    await _validar_unicidad(db, data, exclude_id=product_id)

    new_values = data.model_dump()
    old_values = {key: getattr(product, key) for key in new_values}
    for key, value in new_values.items():
        setattr(product, key, value)
    product.invima_status = calcular_estado_invima(data.invima_registry, data.invima_expiry_date)
    await db.flush()

    changed_old = {k: v for k, v in old_values.items() if v != new_values[k]}
    changed_new = {k: new_values[k] for k in changed_old}
    if changed_new:
        await registrar_auditoria(
            db,
            user_id=user_id,
            action="update",
            entity_type="product",
            entity_id=product_id,
            old_values=changed_old,
            new_values=changed_new,
        )
    # Nombre, sección y stock mínimo se reflejan en mv_current_stock
    await inventory_service.refrescar_stock(db)
    return ProductRead.model_validate(await _get_product_or_404(db, product_id))


async def eliminar_producto(db: AsyncSession, product_id: int, user_id: uuid.UUID | None) -> None:
    """Desactiva un producto (borrado lógico) si no tiene lotes con existencias.

    No se borra físicamente: sus lotes y movimientos deben conservarse para la
    trazabilidad exigida en auditorías de habilitación.
    """
    product = await _get_product_or_404(db, product_id)
    if not product.is_active:
        raise ConflictError("El producto ya está inactivo")

    has_active_lots = (
        await db.execute(
            select(
                exists().where(
                    Lot.product_id == product_id,
                    Lot.status.in_(("disponible", "cuarentena")),
                    Lot.current_quantity > 0,
                )
            )
        )
    ).scalar_one()
    if has_active_lots:
        raise ConflictError(
            "No se puede eliminar: el producto tiene lotes con existencias. "
            "Agótalos o ajústalos antes de eliminarlo."
        )

    product.is_active = False
    await db.flush()
    await registrar_auditoria(
        db,
        user_id=user_id,
        action="delete",
        entity_type="product",
        entity_id=product_id,
        old_values={"is_active": True},
        new_values={"is_active": False},
    )
    await inventory_service.refrescar_stock(db)


async def listar_recetas_producto(db: AsyncSession, product_id: int) -> list[ProductRecipeUsage]:
    """Procedimientos CUPS cuya receta de consumo incluye este producto."""
    await _get_product_or_404(db, product_id)
    result = await db.execute(
        select(ProcedureRecipe, Procedure, MeasurementUnit.abbreviation)
        .join(Procedure, Procedure.id == ProcedureRecipe.procedure_id)
        .outerjoin(MeasurementUnit, MeasurementUnit.id == ProcedureRecipe.unit_id)
        .where(ProcedureRecipe.product_id == product_id)
        .order_by(Procedure.cups_code)
    )
    return [
        ProductRecipeUsage(
            recipe_id=recipe.id,
            procedure_id=procedure.id,
            cups_code=procedure.cups_code,
            procedure_name=procedure.name,
            quantity_per_test=recipe.quantity_per_test,
            unit_abbreviation=abbreviation,
            is_required=bool(recipe.is_required),
        )
        for recipe, procedure, abbreviation in result.all()
    ]


async def listar_secciones(db: AsyncSession) -> list[LabSection]:
    result = await db.execute(
        select(LabSection).where(LabSection.is_active.is_(True)).order_by(LabSection.name)
    )
    return list(result.scalars().all())
