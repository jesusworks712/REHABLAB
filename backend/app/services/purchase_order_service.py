"""Pedidos de compra: borrador → pendiente de aprobación → aprobado → enviado → (parcialmente) recibido.

- "Enviado" (marcado al mandarlo al proveedor) es opcional: un pedido aprobado también se recibe.

- Rechazar devuelve el pedido a borrador con el motivo. Cancelar se permite en cualquier
  estado abierto (si ya hubo recepción parcial, cierra lo pendiente; los lotes recibidos quedan).
- Cantidades y precios en la unidad de medida del producto (igual que lots.unit_cost).
- Recibir crea un lote por línea (con lot_service.crear_lote: movimiento de entrada, auditoría
  y refresco de mv_current_stock), suma lo recibido al ítem y actualiza el último precio
  conocido en el catálogo del proveedor.
- El pedido sugerido usa el stock ÚTIL (sin vencidos ni lo que vence en < 30 días) frente al
  mínimo, descuenta lo que ya está pedido en pedidos abiertos y elige por producto el proveedor
  de su catálogo con mejor calificación, menor tiempo de entrega y menor precio.
"""

import math
import uuid
from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lot import Lot
from app.models.product import MeasurementUnit, Product, Warehouse
from app.models.purchase import PurchaseOrder, PurchaseOrderItem
from app.models.supplier import Supplier, SupplierProduct
from app.models.user import User
from app.schemas.common import Page
from app.schemas.lot import LotCreate
from app.schemas.supplier import IncidentCreate
from app.schemas.purchase import (
    GenerateResult,
    OrderDetail,
    OrderItemRead,
    OrderListItem,
    OrderSupplier,
    OrderWrite,
    ReceivedLot,
    ReceiveRequest,
    SkippedProduct,
)
from app.services import alert_service, inventory_service, lot_service, supplier_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.utils.dates import LAB_TZ, ahora_utc, hoy_bogota, inicio_dia_sql

ESTADOS = {
    "borrador": "Borrador", "pendiente_aprobacion": "Pendiente de aprobación", "aprobado": "Aprobado",
    "enviado": "Enviado al proveedor",
    "parcialmente_recibido": "Parcialmente recibido", "recibido": "Recibido", "cancelado": "Cancelado",
}
ABIERTOS = ("borrador", "pendiente_aprobacion", "aprobado", "enviado", "parcialmente_recibido")
RECIBIBLES = ("aprobado", "enviado", "parcialmente_recibido")


def cop(valor: float) -> str:
    return "$" + f"{valor:,.0f}".replace(",", ".")


def _cantidad(valor: float) -> str:
    texto = f"{valor:,.2f}".rstrip("0").rstrip(".")
    return texto.replace(",", "_").replace(".", ",").replace("_", ".")


# --- Consultas -----------------------------------------------------------------------------------

async def _nombres(db: AsyncSession, ids) -> dict[uuid.UUID, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(ids)))).all())


async def _get(db: AsyncSession, order_id: int, lock: bool = False) -> PurchaseOrder:
    order = await db.get(PurchaseOrder, order_id, with_for_update=lock, populate_existing=lock)
    if order is None:
        raise NotFoundError("Pedido no encontrado")
    return order


async def obtener_pedido(db: AsyncSession, order_id: int) -> OrderDetail:
    order = await _get(db, order_id)
    supplier = await db.get(Supplier, order.supplier_id)
    catalogo = set(
        (await db.execute(select(SupplierProduct.product_id).where(SupplierProduct.supplier_id == order.supplier_id))).scalars()
    )
    rows = (
        await db.execute(
            select(PurchaseOrderItem, Product.name, Product.internal_code, Product.skylab_code,
                   Product.presentation, MeasurementUnit.abbreviation)
            .join(Product, Product.id == PurchaseOrderItem.product_id)
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .where(PurchaseOrderItem.order_id == order_id)
            .order_by(PurchaseOrderItem.id)
            .execution_options(populate_existing=True)
        )
    ).all()
    items = [
        OrderItemRead(
            id=i.id, product_id=i.product_id, product_name=name, internal_code=code, skylab_code=sky, unit=unit,
            presentation=i.presentation, item_tax_rate=float(i.item_tax_rate or 0), quantity=float(i.quantity),
            unit_price=float(i.unit_price), total_price=float(i.total_price),
            quantity_received=float(i.quantity_received),
            pending=max(0.0, float(i.quantity) - float(i.quantity_received)), notes=i.notes,
            in_supplier_catalog=i.product_id in catalogo,
        )
        for i, name, code, sky, pres, unit in rows
    ]
    lotes = (
        await db.execute(
            select(Lot, Product.name, Warehouse.name)
            .join(PurchaseOrderItem, PurchaseOrderItem.id == Lot.purchase_order_item_id)
            .join(Product, Product.id == Lot.product_id)
            .outerjoin(Warehouse, Warehouse.id == Lot.warehouse_id)
            .where(PurchaseOrderItem.order_id == order_id)
            .order_by(Lot.id)
        )
    ).all()
    nombres = await _nombres(db, {order.requested_by, order.approved_by, order.cancelled_by, order.sent_by})
    return OrderDetail(
        id=order.id, order_number=order.order_number, status=order.status,
        supplier=OrderSupplier(
            id=supplier.id, code=supplier.code, business_name=supplier.business_name,
            contact_name=supplier.contact_name, nit=supplier.nit, phone=supplier.phone, email=supplier.email,
            city=supplier.city,
        ),
        notes=order.notes, tax_rate=float(order.tax_rate), subtotal=float(order.subtotal), tax=float(order.tax),
        total=float(order.total), requested_by=order.requested_by,
        requested_by_name=nombres.get(order.requested_by), approved_by_name=nombres.get(order.approved_by),
        approved_at=order.approved_at, sent_by_name=nombres.get(order.sent_by), sent_at=order.sent_at,
        submitted_at=order.submitted_at, rejection_reason=order.rejection_reason,
        cancelled_by_name=nombres.get(order.cancelled_by), cancelled_at=order.cancelled_at,
        cancel_reason=order.cancel_reason, expected_delivery=order.expected_delivery,
        received_at=order.received_at, generated=order.generated, created_at=order.created_at,
        updated_at=order.updated_at, items=items,
        lots=[
            ReceivedLot(
                lot_id=l.id, lot_number=l.lot_number, item_id=l.purchase_order_item_id, product_name=name,
                quantity=float(l.initial_quantity), expiry_date=l.expiry_date, received_date=l.received_date,
                warehouse=bodega,
                arrival_temperature=float(l.arrival_temperature) if l.arrival_temperature is not None else None,
            )
            for l, name, bodega in lotes
        ],
    )


def _list_query():
    items = (
        select(PurchaseOrderItem.order_id, func.count().label("n"))
        .group_by(PurchaseOrderItem.order_id).subquery()
    )
    return (
        select(PurchaseOrder, Supplier.business_name, User.full_name, func.coalesce(items.c.n, 0))
        .join(Supplier, Supplier.id == PurchaseOrder.supplier_id)
        .outerjoin(User, User.id == PurchaseOrder.requested_by)
        .outerjoin(items, items.c.order_id == PurchaseOrder.id)
    )


def _list_item(o: PurchaseOrder, supplier: str, requester: str | None, n: int) -> OrderListItem:
    return OrderListItem(
        id=o.id, order_number=o.order_number, supplier_id=o.supplier_id, supplier_name=supplier, status=o.status,
        items_count=n, subtotal=float(o.subtotal), total=float(o.total), requested_by_name=requester,
        created_at=o.created_at, expected_delivery=o.expected_delivery, generated=o.generated,
    )


async def listar_pedidos(
    db: AsyncSession,
    status: str | None = None,
    supplier_id: int | None = None,
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    requested_by: uuid.UUID | None = None,
    search: str | None = None,
    page: int = 1,
    per_page: int = 25,
) -> Page[OrderListItem]:
    if fecha_inicio and fecha_fin and fecha_fin < fecha_inicio:
        raise BusinessRuleError("La fecha final no puede ser anterior a la inicial")
    filters = []
    if status:
        filters.append(PurchaseOrder.status == status)
    if supplier_id:
        filters.append(PurchaseOrder.supplier_id == supplier_id)
    if fecha_inicio:
        filters.append(PurchaseOrder.created_at >= inicio_dia_sql(fecha_inicio))
    if fecha_fin:
        filters.append(PurchaseOrder.created_at < inicio_dia_sql(fecha_fin + timedelta(days=1)))
    if requested_by:
        filters.append(PurchaseOrder.requested_by == requested_by)
    if search and search.strip():
        filters.append(PurchaseOrder.order_number.ilike(f"%{search.strip()}%"))
    total = (await db.execute(select(func.count(PurchaseOrder.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            _list_query().where(*filters)
            .order_by(PurchaseOrder.created_at.desc(), PurchaseOrder.id.desc())
            .offset((page - 1) * per_page).limit(per_page)
        )
    ).all()
    return Page[OrderListItem].build([_list_item(*r) for r in rows], total, page, per_page)


# --- Crear / editar ------------------------------------------------------------------------------

async def _siguiente_numero(db: AsyncSession) -> str:
    """Consecutivo por año (hora de Bogotá): PO-2026-0001. El lock evita números repetidos."""
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext('rehablab_purchase_order_number'))"))
    prefijo = f"PO-{hoy_bogota().year}-"
    ultimo = (
        await db.execute(
            select(func.max(PurchaseOrder.order_number)).where(PurchaseOrder.order_number.like(prefijo + "%"))
        )
    ).scalar()
    n = int(ultimo.rsplit("-", 1)[1]) + 1 if ultimo else 1
    return f"{prefijo}{n:04d}"


def _recalcular(order: PurchaseOrder, items: list[PurchaseOrderItem]) -> None:
    subtotal = round(sum(float(i.total_price) for i in items), 2)
    order.subtotal = subtotal
    # Si los ítems tienen IVA propio, sumamos el IVA por línea; si no, usamos el del pedido
    if any(i.item_tax_rate is not None for i in items):
        order.tax = round(sum(float(i.total_price) * float(i.item_tax_rate or 0) / 100 for i in items), 2)
    else:
        order.tax = round(subtotal * float(order.tax_rate) / 100, 2)
    order.total = round(subtotal + float(order.tax), 2)


async def _validar(db: AsyncSession, data: OrderWrite) -> tuple[Supplier, dict[int, Product]]:
    supplier = await db.get(Supplier, data.supplier_id)
    if supplier is None or not supplier.is_active:
        raise BusinessRuleError("El proveedor no existe o está inactivo")
    ids = [i.product_id for i in data.items]
    productos = {p.id: p for p in (await db.execute(select(Product).where(Product.id.in_(ids)))).scalars()}
    faltan = [str(i) for i in ids if i not in productos or not productos[i].is_active]
    if faltan:
        raise BusinessRuleError(f"Productos inexistentes o inactivos: {', '.join(faltan)}")
    catalogo = set(
        (await db.execute(select(SupplierProduct.product_id).where(SupplierProduct.supplier_id == supplier.id))).scalars()
    )
    fuera = [productos[i].name for i in ids if i not in catalogo]
    if fuera:
        raise BusinessRuleError(
            f"No están en el catálogo de {supplier.business_name}: {', '.join(fuera)}. "
            "Agrégalos en la ficha del proveedor o elige otro proveedor."
        )
    if data.expected_delivery and data.expected_delivery < hoy_bogota():
        raise BusinessRuleError("La fecha de entrega esperada no puede ser pasada")
    return supplier, productos


def _items(data: OrderWrite) -> list[PurchaseOrderItem]:
    return [
        PurchaseOrderItem(
            product_id=i.product_id, quantity=i.quantity, unit_price=round(i.unit_price, 2),
            total_price=round(i.quantity * i.unit_price, 2), quantity_received=0,
            presentation=i.presentation, item_tax_rate=i.item_tax_rate, notes=i.notes,
        )
        for i in data.items
    ]


async def crear_pedido(db: AsyncSession, data: OrderWrite, user_id: uuid.UUID, generated: bool = False) -> PurchaseOrder:
    supplier, _ = await _validar(db, data)
    order = PurchaseOrder(
        order_number=await _siguiente_numero(db), supplier_id=supplier.id, status="borrador", notes=data.notes,
        tax_rate=data.tax_rate, expected_delivery=data.expected_delivery, requested_by=user_id, generated=generated,
    )
    items = _items(data)
    order.items = items
    _recalcular(order, items)
    db.add(order)
    await db.flush()
    actor = await nombre_usuario(db, user_id)
    origen = "desde el pedido sugerido" if generated else "manual"
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="purchase_order", entity_id=order.id,
        new_values={"order_number": order.order_number, "supplier_id": supplier.id, "total": order.total,
                    "items": [i.model_dump() for i in data.items], "generado": generated},
        description=f"{actor} creó el pedido {order.order_number} ({origen}) para {supplier.business_name}: "
                    f"{len(items)} {'producto' if len(items) == 1 else 'productos'} por {cop(float(order.total))}.",
    )
    return order


async def actualizar_pedido(db: AsyncSession, order_id: int, data: OrderWrite, user_id: uuid.UUID) -> OrderDetail:
    order = await _get(db, order_id, lock=True)
    if order.status != "borrador":
        raise ConflictError(f"Solo se puede editar un pedido en borrador (este está {ESTADOS[order.status].lower()})")
    supplier, productos = await _validar(db, data)
    anteriores = (
        await db.execute(select(PurchaseOrderItem).where(PurchaseOrderItem.order_id == order_id))
    ).scalars().all()
    antes = {i.product_id: (float(i.quantity), float(i.unit_price)) for i in anteriores}
    despues = {i.product_id: (i.quantity, round(i.unit_price, 2)) for i in data.items}
    old = {"supplier_id": order.supplier_id, "notes": order.notes, "tax_rate": float(order.tax_rate),
           "expected_delivery": order.expected_delivery, "total": float(order.total),
           "items": {str(k): {"cantidad": q, "precio": p} for k, (q, p) in antes.items()}}

    for item in anteriores:
        await db.delete(item)
    await db.flush()
    order.supplier_id = supplier.id
    order.notes = data.notes
    order.tax_rate = data.tax_rate
    order.expected_delivery = data.expected_delivery
    nuevos = _items(data)
    for item in nuevos:
        item.order_id = order.id
        db.add(item)
    _recalcular(order, nuevos)
    await db.flush()

    # Descripción con los cambios de ítems
    cambios = []
    nombre = lambda pid: productos[pid].name if pid in productos else f"#{pid}"  # noqa: E731
    for pid, (q, p) in despues.items():
        if pid not in antes:
            cambios.append(f"agregó {nombre(pid)} ({_cantidad(q)})")
        elif antes[pid] != (q, p):
            qa, pa = antes[pid]
            if qa != q:
                cambios.append(f"{nombre(pid)}: cantidad {_cantidad(qa)} → {_cantidad(q)}")
            if pa != p:
                cambios.append(f"{nombre(pid)}: precio {cop(pa)} → {cop(p)}")
    for pid in antes:
        if pid not in despues:
            prod = await db.get(Product, pid)
            cambios.append(f"quitó {prod.name if prod else pid}")
    if old["supplier_id"] != supplier.id:
        cambios.append(f"cambió el proveedor a {supplier.business_name}")
    if old["tax_rate"] != data.tax_rate:
        cambios.append(f"IVA {old['tax_rate']:g} % → {data.tax_rate:g} %")
    if old["notes"] != data.notes:
        cambios.append("editó las notas")
    if old["expected_delivery"] != data.expected_delivery:
        cambios.append("cambió la fecha de entrega")
    actor = await nombre_usuario(db, user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="update", entity_type="purchase_order", entity_id=order.id, old_values=old,
        new_values={"supplier_id": supplier.id, "notes": data.notes, "tax_rate": data.tax_rate,
                    "expected_delivery": data.expected_delivery, "total": float(order.total),
                    "items": {str(k): {"cantidad": q, "precio": p} for k, (q, p) in despues.items()}},
        description=f"{actor} editó el pedido {order.order_number}"
                    + (": " + "; ".join(cambios) if cambios else " (sin cambios)") + f". Total: {cop(float(order.total))}.",
    )
    return await obtener_pedido(db, order.id)


# --- Transiciones de estado ----------------------------------------------------------------------

async def _transicion(
    db: AsyncSession, order_id: int, user_id: uuid.UUID, desde: tuple[str, ...], hacia: str, accion: str,
    texto: str, reason: str | None = None,
) -> OrderDetail:
    order = await _get(db, order_id, lock=True)
    if order.status not in desde:
        raise ConflictError(
            f"El pedido {order.order_number} está {ESTADOS[order.status].lower()}: no se puede {texto}"
        )
    anterior = order.status
    ahora = ahora_utc()
    if hacia == "pendiente_aprobacion":
        n = (await db.execute(select(func.count()).where(PurchaseOrderItem.order_id == order_id))).scalar_one()
        if n == 0:
            raise BusinessRuleError("El pedido no tiene productos")
        order.submitted_at = ahora
        order.rejection_reason = None
    elif hacia == "aprobado":
        order.approved_by, order.approved_at = user_id, ahora
    elif hacia == "enviado":
        order.sent_by, order.sent_at = user_id, ahora
    elif accion == "reject":
        order.rejection_reason = reason
        order.submitted_at = None
    elif hacia == "cancelado":
        order.cancelled_by, order.cancelled_at, order.cancel_reason = user_id, ahora, reason
    order.status = hacia
    await db.flush()

    supplier = await db.get(Supplier, order.supplier_id)
    actor = await nombre_usuario(db, user_id)
    frases = {
        "submit": f"envió a aprobación el pedido {order.order_number} de {supplier.business_name} por {cop(float(order.total))}.",
        "approve": f"aprobó el pedido {order.order_number} de {supplier.business_name} por {cop(float(order.total))}.",
        "reject": f"rechazó el pedido {order.order_number} de {supplier.business_name} y lo devolvió a borrador. Motivo: {reason}",
        "send": f"marcó como enviado al proveedor el pedido {order.order_number} de {supplier.business_name} por {cop(float(order.total))}.",
        "cancel": f"canceló el pedido {order.order_number} de {supplier.business_name}. Motivo: {reason}",
    }
    await registrar_auditoria(
        db, user_id=user_id, action=accion, entity_type="purchase_order", entity_id=order.id,
        old_values={"status": anterior}, new_values={"status": hacia, **({"motivo": reason} if reason else {})},
        description=f"{actor} {frases[accion]}",
        **_FLUJO_TRANSICION.get(accion, lambda o: {})(order),
    )
    if accion == "submit":
        from app.services.notice_service import crear_pedido_aprobacion
        await crear_pedido_aprobacion(db, order.id, order.order_number, supplier.business_name,
                                      float(order.total), user_id)
    elif accion in ("cancel", "reject"):
        from app.services.notice_service import cerrar_avisos_pedido
        motivo = "Pedido cancelado" if accion == "cancel" else "Pedido rechazado y devuelto a borrador"
        await cerrar_avisos_pedido(db, order.id, motivo)
    return await obtener_pedido(db, order.id)


# Mapa de actividad (app/mapa/flujos.py): a quién va cada transición del pedido
_FLUJO_TRANSICION = {
    "submit": lambda o: {"event_type": "solicitud", "target_role": "coordinador"},
    "approve": lambda o: {"event_type": "aprobacion", "target_user_id": o.requested_by},
    "reject": lambda o: {"event_type": "devolucion", "target_user_id": o.requested_by},
}


async def enviar_a_aprobacion(db: AsyncSession, order_id: int, user_id: uuid.UUID) -> OrderDetail:
    return await _transicion(db, order_id, user_id, ("borrador",), "pendiente_aprobacion", "submit", "enviar a aprobación")


async def aprobar(db: AsyncSession, order_id: int, user_id: uuid.UUID) -> OrderDetail:
    return await _transicion(db, order_id, user_id, ("pendiente_aprobacion",), "aprobado", "approve", "aprobar")


async def marcar_enviado(db: AsyncSession, order_id: int, user_id: uuid.UUID) -> OrderDetail:
    return await _transicion(db, order_id, user_id, ("aprobado",), "enviado", "send", "marcar como enviado")


async def rechazar(db: AsyncSession, order_id: int, reason: str, user_id: uuid.UUID) -> OrderDetail:
    return await _transicion(db, order_id, user_id, ("pendiente_aprobacion",), "borrador", "reject", "rechazar", reason)


async def cancelar(db: AsyncSession, order_id: int, reason: str, user_id: uuid.UUID) -> OrderDetail:
    return await _transicion(db, order_id, user_id, ABIERTOS, "cancelado", "cancel", "cancelar", reason)


# --- Recepción -----------------------------------------------------------------------------------

async def recibir(db: AsyncSession, order_id: int, data: ReceiveRequest, user_id: uuid.UUID) -> OrderDetail:
    """Registra lo que llegó: un lote nuevo por línea, con su vencimiento."""
    from app.services.period_service import verificar_periodo_abierto

    await verificar_periodo_abierto(db, hoy_bogota(), "recibir pedidos")
    order = await _get(db, order_id, lock=True)
    if order.status not in RECIBIBLES:
        raise ConflictError(
            f"Solo se reciben pedidos aprobados (el {order.order_number} está {ESTADOS[order.status].lower()})"
        )
    bodegas: dict[int, Warehouse] = {}
    for wid in {data.warehouse_id} | {ln.warehouse_id for ln in data.lines if ln.warehouse_id}:
        wh = await db.get(Warehouse, wid)
        if wh is None or not wh.is_active:
            raise BusinessRuleError("La bodega o nevera seleccionada no existe o está inactiva")
        bodegas[wid] = wh
    items = {
        i.id: i
        for i in (await db.execute(
            select(PurchaseOrderItem).where(PurchaseOrderItem.order_id == order_id).with_for_update()
        )).scalars()
    }
    por_item: dict[int, float] = defaultdict(float)
    for line in data.lines:
        if line.item_id not in items:
            raise BusinessRuleError("Una línea de la recepción no corresponde a este pedido")
        por_item[line.item_id] += line.quantity
    for item_id, cantidad in por_item.items():
        item = items[item_id]
        pendiente = float(item.quantity) - float(item.quantity_received)
        if cantidad > pendiente + 1e-6:
            prod = await db.get(Product, item.product_id)
            raise BusinessRuleError(
                f"De {prod.name} quedan {_cantidad(pendiente)} por recibir y se intentan registrar {_cantidad(cantidad)}"
            )

    supplier = await db.get(Supplier, order.supplier_id)
    lotes_txt = []
    for line in data.lines:
        item = items[line.item_id]
        destino = bodegas[line.warehouse_id or data.warehouse_id]
        prod = await db.get(Product, item.product_id)
        nota_temp = ""
        if line.arrival_temperature is not None:
            t = line.arrival_temperature
            lo, hi = prod.storage_temperature_min, prod.storage_temperature_max
            fuera = (lo is not None and t < float(lo)) or (hi is not None and t > float(hi))
            nota_temp = f" Llegó a {t:.1f} °C".replace(".", ",") + (
                f", FUERA del rango de almacenamiento ({float(lo):g} a {float(hi):g} °C)".replace(".", ",")
                if fuera and lo is not None and hi is not None else ", fuera del rango de almacenamiento" if fuera else ""
            ) + "."
        lote = await lot_service.crear_lote(
            db,
            LotCreate(
                product_id=item.product_id, lot_number=line.lot_number, supplier_id=order.supplier_id,
                warehouse_id=destino.id, initial_quantity=line.quantity, unit_cost=float(item.unit_price),
                invoice_number=data.invoice_number, manufacture_date=line.manufacture_date,
                expiry_date=line.expiry_date,
                notes=(f"Recibido con el pedido {order.order_number}." + nota_temp
                       + (f" {data.notes}" if data.notes else "")),
            ),
            user_id,
        )
        lot = await db.get(Lot, lote.id)
        lot.purchase_order_item_id = item.id
        lot.arrival_temperature = line.arrival_temperature
        item.quantity_received = float(item.quantity_received) + line.quantity
        lotes_txt.append(f"{lote.product.name} lote {line.lot_number} ({_cantidad(line.quantity)}) en {destino.name}"
                         + nota_temp.rstrip("."))

        # Último precio conocido en el catálogo del proveedor
        sp = (await db.execute(select(SupplierProduct).where(
            SupplierProduct.supplier_id == order.supplier_id, SupplierProduct.product_id == item.product_id
        ))).scalar_one_or_none()
        if sp is None:
            db.add(SupplierProduct(supplier_id=order.supplier_id, product_id=item.product_id, unit_price=item.unit_price))
        elif sp.unit_price is None or float(sp.unit_price) != float(item.unit_price):
            sp.unit_price = item.unit_price

    completo = all(float(i.quantity_received) >= float(i.quantity) - 1e-6 for i in items.values())
    anterior = order.status
    order.status = "recibido" if completo else "parcialmente_recibido"
    order.received_at = ahora_utc()
    await db.flush()

    actor = await nombre_usuario(db, user_id)
    estado = "Pedido completo." if completo else "Recepción parcial: quedan productos pendientes."
    await registrar_auditoria(
        db, user_id=user_id, action="receive", entity_type="purchase_order", entity_id=order.id,
        old_values={"status": anterior},
        new_values={"status": order.status, "factura": data.invoice_number, "bodega": data.warehouse_id,
                    "lineas": [l.model_dump() for l in data.lines]},
        description=(f"{actor} registró la recepción del pedido {order.order_number} de {supplier.business_name}. "
                     f"Productos recibidos: {len(por_item)}. Lotes: {'; '.join(lotes_txt)}. {estado}")[:2000],
        event_type="recepcion", target_user_id=order.requested_by,
    )
    if data.incident is not None:
        # Si el incidente no es válido, falla toda la recepción (todo o nada)
        await supplier_service.registrar_incidente(
            db, order.supplier_id,
            IncidentCreate(**data.incident.model_dump(), order_id=order.id),
            user_id,
        )
    await inventory_service.refrescar_stock(db)
    try:
        async with db.begin_nested():
            await alert_service.generar_alertas_stock_minimo(db)
    except Exception:  # noqa: BLE001 — se regeneran al iniciar la API o con POST /alerts/generate
        pass
    return await obtener_pedido(db, order.id)


# --- Pedido sugerido → borradores ----------------------------------------------------------------

async def generar_desde_sugerido(db: AsyncSession, user_id: uuid.UUID) -> GenerateResult:
    """Crea un borrador por proveedor con los productos cuyo stock útil está bajo el mínimo."""
    hoy = hoy_bogota()
    existencias = lot_service.existencias_por_producto(hoy)
    util = func.coalesce(existencias.c.useful, 0)
    productos = (
        await db.execute(
            select(Product, util)
            .outerjoin(existencias, existencias.c.product_id == Product.id)
            .where(Product.is_active.is_(True), Product.stock_minimum > 0, util < Product.stock_minimum)
            .order_by(Product.name)
        )
    ).all()
    if not productos:
        return GenerateResult(orders=[], skipped=[])

    ids = [p.id for p, _ in productos]
    pedido = await pendiente_en_pedidos(db, ids)
    demanda: list[tuple[Product, float]] = []
    omitidos: list[SkippedProduct] = []
    for product, useful in productos:
        objetivo = float(product.stock_maximum) if product.stock_maximum else float(product.stock_minimum)
        cantidad = objetivo - float(useful) - float(pedido.get(product.id) or 0)
        if cantidad <= 0:
            omitidos.append(SkippedProduct(product_id=product.id, product_name=product.name,
                                           reason="Ya está pedido en un pedido abierto"))
            continue
        presentacion = float(product.units_per_presentation or 1)
        if presentacion > 1:
            cantidad = math.ceil(cantidad / presentacion - 1e-9) * presentacion
        demanda.append((product, cantidad))
    return await crear_borradores(
        db, demanda, omitidos, user_id, "Generado desde el pedido sugerido (stock útil bajo el mínimo)."
    )


async def pendiente_en_pedidos(db: AsyncSession, ids: list[int]) -> dict[int, float]:
    """Lo que ya está pedido y no ha llegado (pedidos abiertos, incluidos borradores), por producto."""
    if not ids:
        return {}
    rows = (await db.execute(
        select(PurchaseOrderItem.product_id, func.sum(PurchaseOrderItem.quantity - PurchaseOrderItem.quantity_received))
        .join(PurchaseOrder, PurchaseOrder.id == PurchaseOrderItem.order_id)
        .where(PurchaseOrder.status.in_(ABIERTOS), PurchaseOrderItem.product_id.in_(ids))
        .group_by(PurchaseOrderItem.product_id)
    )).all()
    return {pid: float(q or 0) for pid, q in rows}


async def crear_borradores(
    db: AsyncSession, demanda: list[tuple[Product, float]], omitidos: list[SkippedProduct],
    user_id: uuid.UUID, nota: str,
) -> GenerateResult:
    """Agrupa la demanda (producto, cantidad en su unidad) por el proveedor preferido y crea un
    borrador por proveedor: mejor calificación, menor tiempo de entrega y menor precio."""
    ids = [p.id for p, _ in demanda]
    if not ids:
        return GenerateResult(orders=[], skipped=omitidos)
    ofertas = (
        await db.execute(
            select(SupplierProduct)
            .join(Supplier, Supplier.id == SupplierProduct.supplier_id)
            .where(SupplierProduct.product_id.in_(ids), Supplier.is_active.is_(True))
        )
    ).scalars().all()
    ratings = await supplier_service.calificaciones(db, list({o.supplier_id for o in ofertas}))
    ultimo_costo = dict(
        (await db.execute(
            select(Lot.product_id, Lot.unit_cost).where(Lot.product_id.in_(ids))
            .distinct(Lot.product_id).order_by(Lot.product_id, Lot.received_date.desc(), Lot.id.desc())
        )).all()
    )

    por_proveedor: dict[int, list[tuple[Product, float, float]]] = defaultdict(list)
    for product, cantidad in demanda:
        candidatos = [o for o in ofertas if o.product_id == product.id]
        if not candidatos:
            omitidos.append(SkippedProduct(product_id=product.id, product_name=product.name,
                                           reason="Ningún proveedor activo lo tiene en su catálogo"))
            continue
        mejor = min(
            candidatos,
            key=lambda o: (
                -supplier_service.calificacion(ratings, o.supplier_id).score,
                o.lead_time_days if o.lead_time_days is not None else 10_000,
                float(o.unit_price) if o.unit_price is not None else float("inf"),
            ),
        )
        precio = float(mejor.unit_price) if mejor.unit_price is not None else (
            float(ultimo_costo[product.id]) if product.id in ultimo_costo else None
        )
        if not precio:
            omitidos.append(SkippedProduct(product_id=product.id, product_name=product.name,
                                           reason="Sin precio en el catálogo del proveedor ni compras anteriores"))
            continue
        por_proveedor[mejor.supplier_id].append((product, round(cantidad, 4), round(precio, 2)))

    creados = []
    for supplier_id, lineas in por_proveedor.items():
        data = OrderWrite(
            supplier_id=supplier_id,
            items=[{"product_id": p.id, "quantity": q, "unit_price": pr} for p, q, pr in lineas],
            notes=nota,
        )
        order = await crear_pedido(db, data, user_id, generated=True)
        creados.append(order.id)

    rows = (await db.execute(_list_query().where(PurchaseOrder.id.in_(creados)).order_by(PurchaseOrder.id))).all() if creados else []
    return GenerateResult(orders=[_list_item(*r) for r in rows], skipped=omitidos)


def fecha_local(dt) -> date | None:
    return dt.astimezone(LAB_TZ).date() if dt else None
