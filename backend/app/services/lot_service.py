"""Gestión de lotes: listado FEFO y entrada de lotes nuevos."""

import uuid
from datetime import date, timedelta

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.inventory import InventoryMovement
from app.models.lot import Lot
from app.models.product import Product, Warehouse
from app.models.supplier import Supplier
from app.schemas.lot import LotCreate, LotDetail, LotRead, LotUpdate
from app.services import inventory_service
from app.services.audit_service import registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.utils.dates import hoy_bogota

_LOT_OPTIONS = (selectinload(Lot.supplier), selectinload(Lot.warehouse), selectinload(Lot.product))

# Vencimiento del LOTE (pérdida económica), distinto del vencimiento del registro INVIMA (uso legal).
# Un lote vencido sigue teniendo existencias físicas hasta que se descarta.
ESTADOS_CON_EXISTENCIA = ("disponible", "cuarentena", "vencido")
DIAS_EN_RIESGO = 90  # lotes que vencen en ≤ 90 días: valor en riesgo
DIAS_POR_VENCER = 30  # < 30 días: rojo del semáforo; no cuenta como stock útil para pedidos


def con_existencias() -> tuple:
    """Filtro: lotes con existencias físicas, incluidos los vencidos sin descartar."""
    return (Lot.status.in_(ESTADOS_CON_EXISTENCIA), Lot.current_quantity > 0)


def existencias_por_producto(hoy: date):
    """Subconsulta por producto: existencias físicas (`physical`) y stock útil (`useful`).

    Útil = lotes disponibles que no están vencidos ni vencen en menos de DIAS_POR_VENCER días:
    lo vencido o por vencer se descarta y no cubre la demanda. Se calcula en vivo y no en
    mv_current_stock porque depende de la fecha de hoy (la vista solo se refresca con movimientos).
    """
    corte = hoy + timedelta(days=DIAS_POR_VENCER)
    return (
        select(
            Lot.product_id,
            func.sum(Lot.current_quantity).label("physical"),
            func.coalesce(
                func.sum(Lot.current_quantity).filter(Lot.status == "disponible", Lot.expiry_date >= corte), 0
            ).label("useful"),
        )
        .where(*con_existencias())
        .group_by(Lot.product_id)
        .subquery()
    )


def lote_vencido(hoy: date):
    """Vencido por estado o por fecha (aunque el proceso diario aún no lo haya marcado)."""
    return or_(Lot.status == "vencido", Lot.expiry_date < hoy)


async def listar_lotes(
    db: AsyncSession, product_id: int | None = None, include_expired: bool = False
) -> list[LotRead]:
    """Lotes ordenados por FEFO (primero el que vence antes).

    Por defecto solo los utilizables: con existencias, disponibles o en
    cuarentena y no vencidos por fecha. Con include_expired=True devuelve
    también los vencidos, agotados y retirados (historial completo).
    """
    query = select(Lot).options(*_LOT_OPTIONS)
    if product_id is not None:
        query = query.where(Lot.product_id == product_id)
    if not include_expired:
        query = query.where(
            Lot.status.in_(("disponible", "cuarentena")),
            Lot.current_quantity > 0,
            Lot.expiry_date >= hoy_bogota(),
        )
    query = query.order_by(Lot.expiry_date.asc(), Lot.received_date.asc(), Lot.id.asc())
    result = await db.execute(query)
    return [LotRead.model_validate(lot) for lot in result.scalars().all()]


async def marcar_lotes_vencidos(db: AsyncSession, user_id: uuid.UUID | None = None) -> list[int]:
    """Pasa a 'vencido' los lotes disponibles o en cuarentena cuya fecha ya pasó.

    Así consume_product_fefo() y el stock (mv_current_stock) dejan de contarlos.
    Devuelve los IDs actualizados.
    """
    result = await db.execute(
        update(Lot)
        .where(Lot.status.in_(("disponible", "cuarentena")), Lot.expiry_date < hoy_bogota())
        .values(status="vencido")
        .returning(Lot.id)
    )
    ids = list(result.scalars().all())
    if ids:
        await registrar_auditoria(
            db,
            user_id=user_id,
            action="expire",
            entity_type="lot",
            entity_id=None,
            new_values={"status": "vencido", "lot_ids": ids},
        )
        await inventory_service.refrescar_stock(db)
    return ids


async def obtener_lote(db: AsyncSession, lot_id: int) -> LotDetail:
    result = await db.execute(
        select(Lot)
        .where(Lot.id == lot_id)
        .options(*_LOT_OPTIONS, selectinload(Lot.product))
        .execution_options(populate_existing=True)
    )
    lot = result.scalar_one_or_none()
    if lot is None:
        raise NotFoundError("Lote no encontrado")
    return LotDetail.model_validate(lot)


async def crear_lote(db: AsyncSession, data: LotCreate, user_id: uuid.UUID | None) -> LotDetail:
    """Registra un lote nuevo y su movimiento de entrada en inventory_movements."""
    product = await db.get(Product, data.product_id)
    if product is None or not product.is_active:
        raise NotFoundError("Producto no encontrado o inactivo")
    if await db.get(Warehouse, data.warehouse_id) is None:
        raise BusinessRuleError("La bodega seleccionada no existe")
    if data.supplier_id is not None and await db.get(Supplier, data.supplier_id) is None:
        raise BusinessRuleError("El proveedor seleccionado no existe")

    hoy = hoy_bogota()
    from app.services.period_service import verificar_periodo_abierto
    await verificar_periodo_abierto(db, hoy, "ingresar lotes")
    if data.expiry_date <= hoy:
        raise BusinessRuleError("No se puede ingresar un lote vencido o que vence hoy")

    # El mismo número de lote solo puede repetirse en otra bodega por un traslado parcial
    duplicado = await db.execute(
        select(Lot.id).where(Lot.product_id == data.product_id, Lot.lot_number == data.lot_number)
    )
    if duplicado.first():
        raise ConflictError(
            f"El lote {data.lot_number} ya está registrado para {product.name}. "
            "Si llegaron más unidades del mismo lote, registra una entrada sobre ese lote."
        )

    values = data.model_dump(exclude_none=True)
    values.setdefault("received_date", hoy)
    if "purchase_price" not in values:
        values["purchase_price"] = round(data.initial_quantity * data.unit_cost, 2)

    lot = Lot(**values, current_quantity=data.initial_quantity, status="disponible", created_by=user_id)
    db.add(lot)
    await db.flush()

    db.add(
        InventoryMovement(
            lot_id=lot.id,
            movement_type="entrada",
            quantity=data.initial_quantity,
            unit_cost_at_movement=data.unit_cost,
            reason="Ingreso de lote nuevo",
            reference_document=data.invoice_number,
            warehouse_id=data.warehouse_id,
            created_by=user_id,
        )
    )
    await db.flush()

    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="lot", entity_id=lot.id, new_values=values
    )
    await inventory_service.refrescar_stock(db)
    return await obtener_lote(db, lot.id)


async def actualizar_lote(
    db: AsyncSession, lot_id: int, data: LotUpdate, user_id: uuid.UUID
) -> LotDetail:
    lot = await db.get(Lot, lot_id)
    if lot is None:
        raise NotFoundError("Lote no encontrado")

    old_values = {}
    new_values = {}

    if data.supplier_id is not None:
        if await db.get(Supplier, data.supplier_id) is None:
            raise BusinessRuleError("El proveedor seleccionado no existe")
        if lot.supplier_id != data.supplier_id:
            old_values["supplier_id"] = lot.supplier_id
            lot.supplier_id = data.supplier_id
            new_values["supplier_id"] = data.supplier_id

    if data.unit_cost is not None and lot.unit_cost != data.unit_cost:
        old_values["unit_cost"] = float(lot.unit_cost)
        lot.unit_cost = data.unit_cost
        new_values["unit_cost"] = data.unit_cost

    if data.purchase_price is not None and lot.purchase_price != data.purchase_price:
        old_values["purchase_price"] = float(lot.purchase_price) if lot.purchase_price else None
        lot.purchase_price = data.purchase_price
        new_values["purchase_price"] = data.purchase_price

    if data.invoice_number is not None:
        trimmed = data.invoice_number.strip() or None
        if lot.invoice_number != trimmed:
            old_values["invoice_number"] = lot.invoice_number
            lot.invoice_number = trimmed
            new_values["invoice_number"] = trimmed

    if data.notes is not None:
        trimmed = data.notes.strip() or None
        if lot.notes != trimmed:
            old_values["notes"] = lot.notes
            lot.notes = trimmed
            new_values["notes"] = trimmed

    if not new_values:
        return await obtener_lote(db, lot_id)

    await db.flush()

    product = await db.get(Product, lot.product_id)
    desc = f"Lote {lot.lot_number} de {product.name if product else '?'} actualizado"
    await registrar_auditoria(
        db, user_id=user_id, action="update", entity_type="lot", entity_id=lot_id,
        old_values=old_values, new_values=new_values, description=desc,
    )

    if "unit_cost" in new_values:
        await inventory_service.refrescar_stock(db)

    return await obtener_lote(db, lot_id)
