"""Servicio de pedidos a sedes."""

from datetime import datetime

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.site_orders import SiteLocation, SiteOrder, SiteOrderItem, SiteProduct
from app.services.audit_service import registrar_auditoria
from app.services.exceptions import BusinessRuleError, NotFoundError
from app.utils.dates import ahora_utc


# ── Sedes ──

async def listar_sedes(db: AsyncSession, solo_activas: bool = True) -> list[SiteLocation]:
    q = select(SiteLocation).order_by(SiteLocation.name)
    if solo_activas:
        q = q.where(SiteLocation.is_active.is_(True))
    return list((await db.execute(q)).scalars().all())


async def crear_sede(db: AsyncSession, *, name: str, address: str | None, user_id) -> SiteLocation:
    sede = SiteLocation(name=name, address=address)
    db.add(sede)
    await db.flush()
    await registrar_auditoria(db, user_id=user_id, action="create",
                              entity_type="site_location", entity_id=sede.id,
                              description=f"Creó la sede «{name}».")
    return sede


# ── Productos de sede ──

async def listar_productos(db: AsyncSession, solo_activos: bool = True, q: str | None = None) -> list[SiteProduct]:
    query = select(SiteProduct).order_by(SiteProduct.name)
    if solo_activos:
        query = query.where(SiteProduct.is_active.is_(True))
    if q:
        query = query.where(SiteProduct.name.ilike(f"%{q}%"))
    return list((await db.execute(query)).scalars().all())


async def crear_producto(db: AsyncSession, *, name: str, presentation: str | None,
                         default_supplier: str | None, user_id) -> SiteProduct:
    prod = SiteProduct(name=name.upper().strip(), presentation=presentation, default_supplier=default_supplier)
    db.add(prod)
    await db.flush()
    await registrar_auditoria(db, user_id=user_id, action="create",
                              entity_type="site_product", entity_id=prod.id,
                              description=f"Registró producto de sede «{prod.name}».")
    return prod


async def actualizar_producto(db: AsyncSession, product_id: int, *, user_id, **campos) -> SiteProduct:
    prod = await db.get(SiteProduct, product_id)
    if not prod:
        raise NotFoundError("Producto de sede no encontrado.")
    for k, v in campos.items():
        if v is not None and hasattr(prod, k):
            setattr(prod, k, v.upper().strip() if k == "name" and isinstance(v, str) else v)
    prod.updated_at = ahora_utc()
    await db.flush()
    await registrar_auditoria(db, user_id=user_id, action="update",
                              entity_type="site_product", entity_id=prod.id,
                              description=f"Actualizó producto de sede «{prod.name}».")
    return prod


# ── Pedidos ──

async def _generar_numero(db: AsyncSession, year: int) -> str:
    await db.execute(text("SELECT pg_advisory_xact_lock(733033)"))
    result = await db.execute(
        select(func.max(SiteOrder.order_number))
        .where(SiteOrder.year == year)
    )
    last = result.scalar()
    if last:
        seq = int(last.rsplit("-", 1)[1]) + 1
    else:
        seq = 1
    return f"SEDE-{year}-{seq:04d}"


async def listar_pedidos(
    db: AsyncSession, *, site_location_id: int | None = None,
    year: int | None = None, month: int | None = None, status: str | None = None,
) -> list[dict]:
    q = (
        select(
            SiteOrder.id,
            SiteOrder.order_number,
            SiteOrder.year,
            SiteOrder.month,
            SiteOrder.status,
            SiteOrder.created_at,
            SiteLocation.name.label("location_name"),
            func.count(SiteOrderItem.id).label("item_count"),
        )
        .join(SiteLocation)
        .outerjoin(SiteOrderItem)
        .group_by(SiteOrder.id, SiteLocation.name)
        .order_by(SiteOrder.created_at.desc())
    )
    if site_location_id:
        q = q.where(SiteOrder.site_location_id == site_location_id)
    if year:
        q = q.where(SiteOrder.year == year)
    if month:
        q = q.where(SiteOrder.month == month)
    if status:
        q = q.where(SiteOrder.status == status)
    rows = (await db.execute(q)).all()
    return [dict(r._mapping) for r in rows]


async def obtener_pedido(db: AsyncSession, order_id: int) -> SiteOrder:
    q = (
        select(SiteOrder)
        .options(selectinload(SiteOrder.items).selectinload(SiteOrderItem.product))
        .options(selectinload(SiteOrder.location))
        .options(selectinload(SiteOrder.creator))
        .where(SiteOrder.id == order_id)
    )
    order = (await db.execute(q)).scalar_one_or_none()
    if not order:
        raise NotFoundError("Pedido de sede no encontrado.")
    return order


async def crear_pedido(
    db: AsyncSession, *, site_location_id: int, year: int, month: int,
    notes: str | None, items: list[dict], user_id,
) -> SiteOrder:
    sede = await db.get(SiteLocation, site_location_id)
    if not sede:
        raise NotFoundError("Sede no encontrada.")
    if not sede.is_active:
        raise BusinessRuleError("La sede está inactiva.")

    existing = await db.execute(
        select(SiteOrder.id).where(
            SiteOrder.site_location_id == site_location_id,
            SiteOrder.year == year,
            SiteOrder.month == month,
        )
    )
    if existing.scalar_one_or_none():
        raise BusinessRuleError(f"Ya existe un pedido para {sede.name} en {year}-{month:02d}.")

    order_number = await _generar_numero(db, year)
    order = SiteOrder(
        order_number=order_number,
        site_location_id=site_location_id,
        year=year,
        month=month,
        status="borrador",
        notes=notes,
        created_by=user_id,
    )
    db.add(order)
    await db.flush()

    for item_data in items:
        prod = await db.get(SiteProduct, item_data["site_product_id"])
        if not prod:
            raise NotFoundError(f"Producto #{item_data['site_product_id']} no encontrado.")
        db.add(SiteOrderItem(
            site_order_id=order.id,
            site_product_id=item_data["site_product_id"],
            quantity=item_data["quantity"],
            notes=item_data.get("notes"),
        ))

    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="create",
        entity_type="site_order", entity_id=order.id,
        description=f"Creó pedido {order_number} para {sede.name} ({year}-{month:02d}), {len(items)} productos.",
    )
    return await obtener_pedido(db, order.id)


async def enviar_pedido(db: AsyncSession, order_id: int, *, user_id) -> SiteOrder:
    order = await obtener_pedido(db, order_id)
    if order.status != "borrador":
        raise BusinessRuleError("Solo se pueden enviar pedidos en borrador.")
    order.status = "enviado"
    order.sent_at = ahora_utc()
    order.updated_at = ahora_utc()
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="send",
        entity_type="site_order", entity_id=order.id,
        description=f"Envió el pedido {order.order_number} a {order.location.name}.",
    )
    return order


async def entregar_pedido(
    db: AsyncSession, order_id: int, *, entregas: list[dict], user_id,
) -> SiteOrder:
    order = await obtener_pedido(db, order_id)
    if order.status not in ("enviado",):
        raise BusinessRuleError("Solo se pueden entregar pedidos enviados.")

    items_by_id = {item.id: item for item in order.items}
    for e in entregas:
        item = items_by_id.get(e["item_id"])
        if not item:
            raise NotFoundError(f"Ítem #{e['item_id']} no pertenece a este pedido.")
        item.quantity_delivered = e["quantity_delivered"]

    order.status = "entregado"
    order.delivered_at = ahora_utc()
    order.delivered_by = user_id
    order.updated_at = ahora_utc()
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="deliver",
        entity_type="site_order", entity_id=order.id,
        description=f"Entregó el pedido {order.order_number} a {order.location.name}.",
    )
    return order


async def cancelar_pedido(db: AsyncSession, order_id: int, *, user_id) -> SiteOrder:
    order = await obtener_pedido(db, order_id)
    if order.status not in ("borrador", "enviado"):
        raise BusinessRuleError("No se puede cancelar un pedido entregado.")
    order.status = "cancelado"
    order.updated_at = ahora_utc()
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="cancel",
        entity_type="site_order", entity_id=order.id,
        description=f"Canceló el pedido {order.order_number} a {order.location.name}.",
    )
    return order


async def eliminar_pedido(db: AsyncSession, order_id: int, *, user_id) -> None:
    order = await obtener_pedido(db, order_id)
    if order.status not in ("borrador", "cancelado"):
        raise BusinessRuleError("Solo se pueden eliminar pedidos en borrador o cancelados.")
    numero = order.order_number
    sede = order.location.name
    await db.delete(order)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="delete",
        entity_type="site_order", entity_id=order_id,
        description=f"Eliminó el pedido {numero} de {sede}.",
    )


async def agregar_items(
    db: AsyncSession, order_id: int, *, items: list[dict], user_id,
) -> SiteOrder:
    order = await obtener_pedido(db, order_id)
    if order.status != "borrador":
        raise BusinessRuleError("Solo se pueden modificar pedidos en borrador.")

    for item_data in items:
        prod = await db.get(SiteProduct, item_data["site_product_id"])
        if not prod:
            raise NotFoundError(f"Producto #{item_data['site_product_id']} no encontrado.")
        db.add(SiteOrderItem(
            site_order_id=order.id,
            site_product_id=item_data["site_product_id"],
            quantity=item_data["quantity"],
            notes=item_data.get("notes"),
        ))

    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="update",
        entity_type="site_order", entity_id=order.id,
        description=f"Agregó {len(items)} productos al pedido {order.order_number}.",
    )
    return await obtener_pedido(db, order.id)


async def eliminar_item(db: AsyncSession, item_id: int, *, user_id) -> None:
    item = await db.get(SiteOrderItem, item_id)
    if not item:
        raise NotFoundError("Ítem no encontrado.")
    order = await obtener_pedido(db, item.site_order_id)
    if order.status != "borrador":
        raise BusinessRuleError("Solo se pueden modificar pedidos en borrador.")
    await db.delete(item)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="update",
        entity_type="site_order", entity_id=order.id,
        description=f"Eliminó un producto del pedido {order.order_number}.",
    )


# ── Carga masiva de productos (desde los Excel) ──

async def cargar_productos_masivo(
    db: AsyncSession, productos: list[dict], *, user_id,
) -> dict:
    creados = 0
    existentes = 0
    for p in productos:
        name = p["name"].upper().strip()
        exists = (await db.execute(select(SiteProduct.id).where(SiteProduct.name == name))).scalar_one_or_none()
        if exists:
            existentes += 1
            continue
        db.add(SiteProduct(
            name=name,
            presentation=p.get("presentation"),
            default_supplier=p.get("default_supplier"),
        ))
        creados += 1
    await db.flush()
    if creados:
        await registrar_auditoria(
            db, user_id=user_id, action="bulk_create",
            entity_type="site_product", entity_id=None,
            description=f"Cargó {creados} productos de sede ({existentes} ya existían).",
        )
    return {"creados": creados, "existentes": existentes}
