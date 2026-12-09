"""Pedido mensual por sección (formato de pedido del laboratorio; migración 016).

Dra. Pilar (dic. 2026): los bacteriólogos consultan la estadística y REALIZAN el formato de pedido de
su sección; ella lo revisa después del inventario y autoriza. Estadística (Elizabeth) y la bodega
(Jair) lo consultan. Flujo:

    borrador (bacteriólogo) → enviado → revisado (coordinación fija lo aprobado)
            ↑________ devuelto con motivo ________|
    revisado → consolidado: lo aprobado de una o varias secciones se convierte en pedidos de compra
    en BORRADOR, uno por proveedor (`purchase_order_service.crear_borradores`). Nada se envía ni se
    aprueba solo: el pedido de compra sigue su propia aprobación.

Las cantidades van en presentaciones (cajas o kits). La sugerencia sale de la estadística de pedido
del mes (`ordering_statistics.to_order`); si no está calculada, la sugerencia queda vacía.
"""

import re
import uuid
from collections import defaultdict

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.lab import OrderingStatistic, SectionOrder, SectionOrderItem
from app.models.product import LabSection, MeasurementUnit, Product
from app.models.user import User
from app.schemas.purchase import GenerateResult, SkippedProduct
from app.services import kardex_service, lot_service, period_service, purchase_order_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.utils.dates import ahora_utc, hoy_bogota
from app.utils.excel import Col, Report, Sheet

ESTADOS = ("borrador", "enviado", "revisado", "consolidado", "cancelado")
ETIQUETAS = {"borrador": "Borrador", "enviado": "Enviado a revisión", "revisado": "Revisado",
             "consolidado": "Consolidado en compras", "cancelado": "Cancelado"}
REVISAN = ("admin", "coordinador")
CONSOLIDAN = ("admin", "coordinador", "estadistica")
_PERIODO = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _q(v) -> str:
    return f"{float(v):,.2f}".rstrip("0").rstrip(".").replace(",", "_").replace(".", ",").replace("_", ".")


def _f(v) -> float | None:
    return None if v is None else float(v)


async def _secciones_actor(db: AsyncSession, actor: User) -> list[int] | None:
    """None = todas; el bacteriólogo, solo las suyas."""
    if actor.role != "bacteriologo":
        return None
    return [s["id"] for s in await kardex_service.secciones_de(db, actor.id)]


async def _cargar(db: AsyncSession, order_id: int, bloquear: bool = False) -> SectionOrder:
    q = select(SectionOrder).where(SectionOrder.id == order_id).options(selectinload(SectionOrder.items))
    if bloquear:
        q = q.with_for_update(of=SectionOrder)
    o = (await db.execute(q)).scalar_one_or_none()
    if o is None:
        raise NotFoundError("Pedido de sección no encontrado")
    return o


async def _verificar_seccion(db: AsyncSession, actor: User, section_id: int) -> None:
    propias = await _secciones_actor(db, actor)
    if propias is not None and section_id not in propias:
        raise BusinessRuleError("Solo puedes hacer el pedido de tus secciones asignadas")


async def _siguiente_numero(db: AsyncSession) -> str:
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext('rehablab_section_order_number'))"))
    prefijo = f"PS-{hoy_bogota().year}-"
    ultimo = (await db.execute(select(func.max(SectionOrder.number))
                               .where(SectionOrder.number.like(prefijo + "%")))).scalar()
    n = int(ultimo.rsplit("-", 1)[1]) + 1 if ultimo else 1
    return f"{prefijo}{n:04d}"


async def _serializar(db: AsyncSession, pedidos: list[SectionOrder], detalle: bool = False) -> list[dict]:
    if not pedidos:
        return []
    secciones = dict((await db.execute(select(LabSection.id, LabSection.name))).all())
    uids = {u for o in pedidos for u in (o.created_by, o.submitted_by, o.reviewed_by, o.consolidated_by) if u}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all()) if uids else {}
    pids = sorted({i.product_id for o in pedidos for i in o.items})
    productos = {p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_(pids)))).all()} if pids else {}
    unidades = dict((await db.execute(select(MeasurementUnit.id, MeasurementUnit.abbreviation))).all())
    util = poder = {}
    if detalle and pids:
        ex = lot_service.existencias_por_producto(hoy_bogota())
        util = {pid: float(u) for pid, u in (await db.execute(
            select(ex.c.product_id, ex.c.useful).where(ex.c.product_id.in_(pids)))).all()}
        poder = await kardex_service.saldos_en_poder(db, pids)

    out = []
    for o in pedidos:
        items = []
        for i in o.items:
            p = productos.get(i.product_id)
            rend = float(p.units_per_presentation) if p and p.units_per_presentation else None
            item = {
                "id": i.id, "product_id": i.product_id, "product_name": p.name if p else None,
                "internal_code": p.internal_code if p else None, "presentation": p.presentation if p else None,
                "unit": unidades.get(p.unit_id) if p and p.unit_id else None, "units_per_presentation": rend,
                "suggested_quantity": _f(i.suggested_quantity), "requested_quantity": float(i.requested_quantity),
                "approved_quantity": _f(i.approved_quantity), "notes": i.notes,
            }
            if detalle:
                item["useful_stock"] = round(util.get(i.product_id, 0.0), 2)
                item["holders_stock"] = round(poder.get(i.product_id, 0.0), 2)
            items.append(item)
        out.append({
            "id": o.id, "number": o.number, "period": o.period, "status": o.status,
            "status_label": ETIQUETAS.get(o.status, o.status),
            "section_id": o.section_id, "section": secciones.get(o.section_id), "notes": o.notes,
            "created_by": nombres.get(o.created_by), "created_by_id": str(o.created_by), "created_at": o.created_at,
            "submitted_at": o.submitted_at, "submitted_by": nombres.get(o.submitted_by),
            "reviewed_at": o.reviewed_at, "reviewed_by": nombres.get(o.reviewed_by), "review_notes": o.review_notes,
            "consolidated_at": o.consolidated_at, "consolidated_by": nombres.get(o.consolidated_by),
            "cancel_reason": o.cancel_reason,
            "lines": len(items), "lines_requested": sum(1 for x in items if x["requested_quantity"] > 0),
            **({"items": items} if detalle else {}),
        })
    return out


# --- Consultas ------------------------------------------------------------------------------------

async def listar(db: AsyncSession, actor: User, period: str | None = None, section_id: int | None = None,
                 status: str | None = None) -> list[dict]:
    q = select(SectionOrder).options(selectinload(SectionOrder.items)).order_by(
        SectionOrder.period.desc(), SectionOrder.id.desc())
    if period:
        q = q.where(SectionOrder.period == period)
    if section_id:
        q = q.where(SectionOrder.section_id == section_id)
    if status:
        q = q.where(SectionOrder.status == status)
    propias = await _secciones_actor(db, actor)
    if propias is not None:
        q = q.where(SectionOrder.section_id.in_(propias or [0]))
    return await _serializar(db, list((await db.execute(q.limit(300))).scalars()))


async def detalle(db: AsyncSession, actor: User, order_id: int) -> dict:
    o = await _cargar(db, order_id)
    propias = await _secciones_actor(db, actor)
    if propias is not None and o.section_id not in propias:
        raise NotFoundError("Pedido de sección no encontrado")
    return (await _serializar(db, [o], detalle=True))[0]


async def secciones_disponibles(db: AsyncSession, actor: User) -> list[dict]:
    propias = await _secciones_actor(db, actor)
    q = select(LabSection.id, LabSection.name).where(LabSection.is_active.is_(True)).order_by(LabSection.name)
    if propias is not None:
        q = q.where(LabSection.id.in_(propias or [0]))
    return [{"id": i, "name": n} for i, n in (await db.execute(q)).all()]


async def productos_seccion(db: AsyncSession, actor: User, section_id: int) -> list[dict]:
    """Productos activos de la sección (para agregar renglones al pedido)."""
    await _verificar_seccion(db, actor, section_id)
    rows = (await db.execute(
        select(Product.id, Product.name, Product.internal_code, Product.presentation, Product.units_per_presentation)
        .where(Product.section_id == section_id, Product.is_active.is_(True)).order_by(Product.name))).all()
    return [{"id": r.id, "name": r.name, "internal_code": r.internal_code, "presentation": r.presentation,
             "units_per_presentation": _f(r.units_per_presentation)} for r in rows]


# --- Acciones -------------------------------------------------------------------------------------

async def crear(db: AsyncSession, actor: User, period: str, section_id: int, notes: str | None = None) -> dict:
    """Crea el pedido de la sección para el mes, con un renglón por producto activo de la sección y la
    sugerencia de la estadística de ese mes (a pedir, en presentaciones)."""
    if not _PERIODO.match(period or ""):
        raise BusinessRuleError("El mes debe tener la forma AAAA-MM")
    seccion = await db.get(LabSection, section_id)
    if seccion is None or not seccion.is_active:
        raise NotFoundError("Sección no encontrada o inactiva")
    await _verificar_seccion(db, actor, section_id)
    existe = (await db.execute(select(SectionOrder.number).where(
        SectionOrder.section_id == section_id, SectionOrder.period == period,
        SectionOrder.status != "cancelado"))).scalar()
    if existe:
        raise ConflictError(f"{seccion.name} ya tiene el pedido {existe} para {period}")

    productos = (await db.execute(select(Product.id).where(
        Product.section_id == section_id, Product.is_active.is_(True)).order_by(Product.name))).scalars().all()
    sugerido = dict((await db.execute(select(OrderingStatistic.product_id, OrderingStatistic.to_order).where(
        OrderingStatistic.calculated_for_period == period,
        OrderingStatistic.product_id.in_(productos or [0])))).all())

    o = SectionOrder(number=await _siguiente_numero(db), period=period, section_id=section_id,
                     status="borrador", notes=(notes or "").strip() or None, created_by=actor.id)
    for pid in productos:
        s = sugerido.get(pid)
        o.items.append(SectionOrderItem(product_id=pid, suggested_quantity=s,
                                        requested_quantity=float(s) if s and float(s) > 0 else 0))
    db.add(o)
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="create", entity_type="section_order", entity_id=o.id,
        new_values={"number": o.number, "period": period, "section": seccion.name, "lines": len(productos)},
        description=(f"{await nombre_usuario(db, actor.id)} creó el pedido {o.number} de {seccion.name} "
                     f"para {period} ({len(productos)} productos; sugerencia de la estadística: "
                     f"{'sí' if sugerido else 'no calculada'})."),
        section_id=section_id,
    )
    return await detalle(db, actor, o.id)


async def actualizar(db: AsyncSession, actor: User, order_id: int, lines: list[dict], notes: str | None) -> dict:
    """Guarda las cantidades pedidas (presentaciones) mientras está en borrador. Un producto nuevo debe
    ser de la misma sección."""
    o = await _cargar(db, order_id, bloquear=True)
    await _verificar_seccion(db, actor, o.section_id)
    if o.status != "borrador":
        raise BusinessRuleError("Solo se modifica un pedido en borrador")
    por_producto = {i.product_id: i for i in o.items}
    nuevos = [l["product_id"] for l in lines if l["product_id"] not in por_producto]
    if nuevos:
        validos = set((await db.execute(select(Product.id).where(
            Product.id.in_(nuevos), Product.section_id == o.section_id, Product.is_active.is_(True)))).scalars())
        if set(nuevos) - validos:
            raise BusinessRuleError("Hay productos que no son de esta sección o están inactivos")
    cambios = 0
    for l in lines:
        item = por_producto.get(l["product_id"])
        if item is None:
            item = SectionOrderItem(product_id=l["product_id"], requested_quantity=0)
            o.items.append(item)
        if float(item.requested_quantity or 0) != l["requested_quantity"] or (item.notes or None) != l.get("notes"):
            cambios += 1
        item.requested_quantity = l["requested_quantity"]
        item.notes = (l.get("notes") or "").strip() or None
    if notes is not None:
        o.notes = notes.strip() or None
    o.updated_at = ahora_utc()
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="update", entity_type="section_order", entity_id=o.id,
        new_values={"lines_changed": cambios},
        description=f"{await nombre_usuario(db, actor.id)} modificó el pedido {o.number} ({cambios} renglones).",
        section_id=o.section_id,
    )
    return await detalle(db, actor, o.id)


async def enviar(db: AsyncSession, actor: User, order_id: int) -> dict:
    o = await _cargar(db, order_id, bloquear=True)
    await _verificar_seccion(db, actor, o.section_id)
    if o.status != "borrador":
        raise BusinessRuleError("Solo se envía un pedido en borrador")
    if not any(float(i.requested_quantity) > 0 for i in o.items):
        raise BusinessRuleError("El pedido no tiene cantidades: escriba al menos una")
    o.status, o.submitted_at, o.submitted_by = "enviado", ahora_utc(), actor.id
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="submit", entity_type="section_order", entity_id=o.id,
        description=f"{await nombre_usuario(db, actor.id)} envió a revisión el pedido {o.number}.",
        event_type="solicitud", target_role="coordinador", section_id=o.section_id,
    )
    return await detalle(db, actor, o.id)


async def revisar(db: AsyncSession, actor: User, order_id: int, lines: list[dict], review_notes: str | None) -> dict:
    """La coordinadora fija lo aprobado de cada renglón (por defecto, lo pedido)."""
    o = await _cargar(db, order_id, bloquear=True)
    if o.status != "enviado":
        raise BusinessRuleError("Solo se revisa un pedido enviado")
    aprobado = {l["item_id"]: l["approved_quantity"] for l in lines}
    ids = {i.id for i in o.items}
    if set(aprobado) - ids:
        raise BusinessRuleError("Hay renglones que no son de este pedido")
    distintos = 0
    for i in o.items:
        i.approved_quantity = aprobado.get(i.id, float(i.requested_quantity))
        if float(i.approved_quantity) != float(i.requested_quantity):
            distintos += 1
    o.status, o.reviewed_at, o.reviewed_by = "revisado", ahora_utc(), actor.id
    o.review_notes = (review_notes or "").strip() or None
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="approve", entity_type="section_order", entity_id=o.id,
        new_values={"changed_lines": distintos},
        description=(f"{await nombre_usuario(db, actor.id)} revisó el pedido {o.number}"
                     + (f" y cambió {distintos} cantidades." if distintos else " sin cambios.")),
        event_type="aprobacion", target_user_id=o.created_by, section_id=o.section_id,
    )
    return await detalle(db, actor, o.id)


async def devolver(db: AsyncSession, actor: User, order_id: int, reason: str) -> dict:
    o = await _cargar(db, order_id, bloquear=True)
    if o.status not in ("enviado", "revisado"):
        raise BusinessRuleError("Solo se devuelve un pedido enviado o revisado")
    o.status, o.review_notes = "borrador", reason.strip()
    o.submitted_at = o.submitted_by = o.reviewed_at = o.reviewed_by = None
    for i in o.items:
        i.approved_quantity = None
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="reject", entity_type="section_order", entity_id=o.id,
        new_values={"reason": reason.strip()},
        description=f"{await nombre_usuario(db, actor.id)} devolvió el pedido {o.number}: {reason.strip()}",
        event_type="devolucion", target_user_id=o.created_by, section_id=o.section_id,
    )
    return await detalle(db, actor, o.id)


async def cancelar(db: AsyncSession, actor: User, order_id: int, reason: str) -> dict:
    o = await _cargar(db, order_id, bloquear=True)
    await _verificar_seccion(db, actor, o.section_id)
    if o.status in ("consolidado", "cancelado"):
        raise BusinessRuleError("El pedido ya está consolidado o cancelado")
    if actor.role not in REVISAN and o.status != "borrador":
        raise BusinessRuleError("Después de enviarlo, solo coordinación puede cancelarlo")
    o.status, o.cancel_reason = "cancelado", reason.strip()
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="cancel", entity_type="section_order", entity_id=o.id,
        new_values={"reason": reason.strip()},
        description=f"{await nombre_usuario(db, actor.id)} canceló el pedido {o.number}: {reason.strip()}",
        section_id=o.section_id,
    )
    return await detalle(db, actor, o.id)


async def consolidar(db: AsyncSession, actor: User, order_ids: list[int]) -> dict:
    """Suma lo APROBADO de los pedidos revisados (presentaciones × rendimiento = cantidad en la unidad
    del producto) y crea pedidos de compra en borrador, uno por proveedor."""
    pedidos = [await _cargar(db, oid, bloquear=True) for oid in sorted(set(order_ids))]
    malos = [o.number for o in pedidos if o.status != "revisado"]
    if malos:
        raise BusinessRuleError(f"Solo se consolidan pedidos revisados: {', '.join(malos)}")
    total: dict[int, float] = defaultdict(float)
    for o in pedidos:
        for i in o.items:
            if i.approved_quantity and float(i.approved_quantity) > 0:
                total[i.product_id] += float(i.approved_quantity)
    if not total:
        raise BusinessRuleError("Los pedidos no tienen cantidades aprobadas")
    productos = {p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_(list(total))))).all()}
    demanda, omitidos = [], []
    for pid, pres in total.items():
        p = productos[pid]
        rend = float(p.units_per_presentation or 0)
        if rend <= 0:
            omitidos.append(SkippedProduct(product_id=p.id, product_name=p.name,
                                           reason="Sin rendimiento por presentación: no se sabe cuántas unidades trae la caja"))
            continue
        demanda.append((p, round(pres * rend, 4)))
    numeros = ", ".join(o.number for o in pedidos)
    resultado: GenerateResult = await purchase_order_service.crear_borradores(
        db, demanda, omitidos, actor.id, f"Consolidado de los pedidos de sección {numeros}.")
    ahora = ahora_utc()
    for o in pedidos:
        o.status, o.consolidated_at, o.consolidated_by = "consolidado", ahora, actor.id
    await db.flush()
    for o in pedidos:
        await registrar_auditoria(
            db, user_id=actor.id, action="generate", entity_type="section_order", entity_id=o.id,
            new_values={"purchase_orders": [x.order_number for x in resultado.orders]},
            description=(f"{await nombre_usuario(db, actor.id)} consolidó el pedido {o.number} en "
                         f"{len(resultado.orders)} pedido(s) de compra en borrador."),
            section_id=o.section_id,
        )
    return {"orders": [x.model_dump() for x in resultado.orders],
            "skipped": [x.model_dump() for x in resultado.skipped], "section_orders": numeros}


# --- Excel ----------------------------------------------------------------------------------------

async def reporte(db: AsyncSession, actor: User, order_id: int) -> Report:
    d = await detalle(db, actor, order_id)
    y, m = int(d["period"][:4]), int(d["period"][5:])
    filas = [{**i, "codigo": i["internal_code"] or "", "pres": i["presentation"] or ""} for i in d["items"]
             if i["requested_quantity"] > 0 or (i["suggested_quantity"] or 0) > 0 or i["approved_quantity"]]
    return Report(
        title=f"Formato de pedido — {d['section']} — {period_service.nombre_periodo(y, m)}",
        filename=f"pedido_{d['number']}.xlsx",
        filters=[f"Pedido {d['number']} · {d['status_label']}", f"Elaboró: {d['created_by'] or '—'}",
                 f"Revisó: {d['reviewed_by'] or 'pendiente'}"],
        sheets=[Sheet(
            name="Pedido",
            columns=[Col("Código", "codigo", width=12), Col("Producto", "product_name", width=44),
                     Col("Presentación", "pres", width=18),
                     Col("Rendimiento", "units_per_presentation", "qty", width=12),
                     Col("Stock útil", "useful_stock", "qty", width=11),
                     Col("Con bacteriólogos", "holders_stock", "qty", width=13),
                     Col("Sugerido (estadística)", "suggested_quantity", "qty", width=13),
                     Col("Pedido", "requested_quantity", "qty", width=10, total=True),
                     Col("Aprobado", "approved_quantity", "qty", width=10, total=True),
                     Col("Observaciones", "notes", width=30)],
            rows=filas,
            notes=["Cantidades en presentaciones (cajas o kits).",
                   "Sugerido = «a pedir» de la estadística del mes, si estaba calculada.",
                   *( [f"Observaciones de la revisión: {d['review_notes']}"] if d["review_notes"] else [] )],
            empty_message="El pedido no tiene cantidades.",
        )],
    )
