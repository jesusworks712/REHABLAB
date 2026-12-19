"""Avisos entre roles de la bodega (migración 015).

Entrevista a Jair (dic. 2026):
- «Los bacteriólogos me informan verbalmente» cuando algo se acaba → aviso «por_agotarse» del
  bacteriólogo a la bodega.
- Cuando algo hace falta «se le informa directamente a la doctora Pilar y de ahí a Elizabeth» →
  aviso «faltante» de la bodega a coordinación y estadística (importante). Jair puede escalar un
  aviso del bacteriólogo y queda enlazado (parent_id).
- La factura «se entrega a contabilidad con copia a … Elizabeth» → al subirla se crea un aviso
  «factura» para estadística y coordinación.
Un aviso no mueve inventario ni crea pedidos: quien lo recibe lo marca atendido con su respuesta.
"""

import uuid

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lab import BacteriologistSection, PurchaseInvoice, SupplyNotice
from app.models.product import LabSection, MeasurementUnit, Product
from app.models.purchase import PurchaseOrder, PurchaseOrderItem
from app.models.user import User
from app.schemas.lab import NoticeCreate
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError, PermissionDeniedError
from app.services.kardex_service import secciones_de
from app.services.lot_service import existencias_por_producto
from app.utils.dates import ahora_utc, hoy_bogota

# Destino fijo por tipo de aviso (no se escoge a mano: así llega siempre a quien corresponde)
DESTINOS: dict[str, tuple[str, ...]] = {
    "por_agotarse": ("auxiliar",),
    "faltante": ("coordinador", "estadistica"),
    "factura": ("estadistica", "coordinador"),
    "factura_bacteriologo": ("bacteriologo",),
    "pedido_aprobacion": ("coordinador",),
}
QUIEN_CREA: dict[str, tuple[str, ...]] = {
    "por_agotarse": ("admin", "coordinador", "bacteriologo"),
    "faltante": ("admin", "coordinador", "auxiliar"),
}
ETIQUETAS = {"por_agotarse": "se está acabando", "faltante": "hace falta pedir", "factura": "factura recibida",
             "factura_bacteriologo": "llegaron reactivos para tu sección",
             "pedido_aprobacion": "pedido pendiente de aprobación", "otro": "aviso"}


def _puede_atender(n: SupplyNotice, actor: User) -> bool:
    return n.status == "abierto" and (actor.role == "admin" or actor.role in (n.target_roles or []))


def _visible(actor: User, mis_secciones: list[int] | None = None):
    if actor.role == "admin":
        return True
    base = or_(SupplyNotice.target_roles.any(actor.role), SupplyNotice.created_by == actor.id)
    if actor.role == "bacteriologo" and mis_secciones is not None:
        return or_(
            base & (SupplyNotice.kind != "factura_bacteriologo"),
            (SupplyNotice.kind == "factura_bacteriologo") & SupplyNotice.section_id.in_(mis_secciones),
            SupplyNotice.created_by == actor.id,
        )
    return base


async def _filas(db: AsyncSession, avisos: list[SupplyNotice], actor: User) -> list[dict]:
    if not avisos:
        return []
    uids = {u for n in avisos for u in (n.created_by, n.attended_by) if u}
    usuarios = {u.id: u for u in (await db.scalars(select(User).where(User.id.in_(uids)))).all()}
    pids = {n.product_id for n in avisos if n.product_id}
    productos, stock = {}, {}
    if pids:
        productos = {r.id: r for r in (await db.execute(
            select(Product.id, Product.name, Product.internal_code, MeasurementUnit.abbreviation.label("unit"))
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id).where(Product.id.in_(pids))
        )).all()}
        ex = existencias_por_producto(hoy_bogota())
        stock = {r.product_id: r for r in (await db.execute(select(ex).where(ex.c.product_id.in_(pids)))).all()}
    secciones = {}
    sids = {n.section_id for n in avisos if n.section_id}
    if sids:
        secciones = dict((await db.execute(select(LabSection.id, LabSection.name).where(LabSection.id.in_(sids)))).all())
    oids = {n.purchase_order_id for n in avisos if n.purchase_order_id}
    pedidos_rows = (await db.execute(select(PurchaseOrder.id, PurchaseOrder.order_number, PurchaseOrder.status,
                                                     PurchaseOrder.cancel_reason, PurchaseOrder.rejection_reason)
                                     .where(PurchaseOrder.id.in_(oids)))).all() if oids else []
    pedidos = {r.id: r for r in pedidos_rows}
    iids = {n.invoice_id for n in avisos if n.invoice_id}
    facturas = {r.id: r for r in (await db.execute(
        select(PurchaseInvoice.id, PurchaseInvoice.file_name, PurchaseInvoice.invoice_number)
        .where(PurchaseInvoice.id.in_(iids)))).all()} if iids else {}

    out = []
    for n in avisos:
        autor = usuarios.get(n.created_by)
        p = productos.get(n.product_id)
        s = stock.get(n.product_id)
        f = facturas.get(n.invoice_id)
        out.append({
            "id": n.id, "kind": n.kind, "priority": n.priority, "target_roles": list(n.target_roles or []),
            "message": n.message, "status": n.status, "parent_id": n.parent_id,
            "product_id": n.product_id, "product_name": p.name if p else None, "unit": p.unit if p else None,
            "useful_stock": float(s.useful) if s is not None and s.useful is not None else (0.0 if p else None),
            "section_id": n.section_id, "section": secciones.get(n.section_id),
            "purchase_order_id": n.purchase_order_id, "order_number": pedidos[n.purchase_order_id].order_number if n.purchase_order_id in pedidos else None, "order_status": pedidos[n.purchase_order_id].status if n.purchase_order_id in pedidos else None, "order_note": (pedidos[n.purchase_order_id].cancel_reason or pedidos[n.purchase_order_id].rejection_reason) if n.purchase_order_id in pedidos else None,
            "invoice_id": n.invoice_id, "invoice_file": f.file_name if f else None,
            "invoice_number": f.invoice_number if f else None,
            "created_by_id": str(n.created_by), "created_by": autor.full_name if autor else None,
            "created_by_role": autor.role if autor else None, "created_at": n.created_at,
            "attended_by": usuarios[n.attended_by].full_name if n.attended_by in usuarios else None,
            "attended_at": n.attended_at, "response": n.response,
            "can_attend": _puede_atender(n, actor),
            "can_escalate": n.kind == "por_agotarse" and _puede_atender(n, actor) and actor.role in QUIEN_CREA["faltante"],
        })
    return out


async def _secciones_bact(db: AsyncSession, actor: User) -> list[int] | None:
    if actor.role != "bacteriologo":
        return None
    rows = await secciones_de(db, actor.id)
    return [s["id"] for s in rows]


async def listar(db: AsyncSession, actor: User, status: str | None = None, box: str = "recibidos") -> list[dict]:
    mis = await _secciones_bact(db, actor)
    q = select(SupplyNotice).where(_visible(actor, mis))
    if box == "recibidos" and actor.role != "admin":
        q = q.where(SupplyNotice.target_roles.any(actor.role))
    elif box == "enviados":
        q = q.where(SupplyNotice.created_by == actor.id)
    if status:
        q = q.where(SupplyNotice.status == status)
    q = q.order_by((SupplyNotice.status == "abierto").desc(), (SupplyNotice.priority == "importante").desc(),
                   SupplyNotice.created_at.desc()).limit(300)
    return await _filas(db, list((await db.scalars(q)).all()), actor)


async def abiertos(db: AsyncSession, actor: User) -> dict:
    mis = await _secciones_bact(db, actor)
    q = select(SupplyNotice.priority).where(SupplyNotice.status == "abierto")
    if actor.role != "admin":
        q = q.where(_visible(actor, mis))
    pr = (await db.scalars(q)).all()
    return {"open": len(pr), "important": sum(1 for p in pr if p == "importante")}


async def _crear(db: AsyncSession, *, kind: str, message: str, user_id: uuid.UUID, priority: str = "normal",
                 product_id: int | None = None, section_id: int | None = None, purchase_order_id: int | None = None,
                 invoice_id: int | None = None, parent_id: int | None = None) -> SupplyNotice:
    n = SupplyNotice(kind=kind, priority=priority, target_roles=list(DESTINOS[kind]), message=message.strip(),
                     product_id=product_id, section_id=section_id, purchase_order_id=purchase_order_id,
                     invoice_id=invoice_id, parent_id=parent_id, created_by=user_id)
    db.add(n)
    await db.flush()
    return n


async def crear(db: AsyncSession, data: NoticeCreate, actor: User) -> dict:
    if actor.role not in QUIEN_CREA.get(data.kind, ()):
        raise PermissionDeniedError("Tu rol no puede enviar este tipo de aviso")
    producto = None
    if data.product_id:
        producto = await db.get(Product, data.product_id)
        if producto is None or not producto.is_active:
            raise NotFoundError("Producto no encontrado o inactivo")
    seccion = producto.section_id if producto else None
    if actor.role == "bacteriologo":
        mias = await secciones_de(db, actor.id)
        ids = [s["id"] for s in mias]
        if producto and producto.section_id not in ids:
            raise BusinessRuleError(f"«{producto.name}» no es de tus secciones")
        seccion = seccion or next((s["id"] for s in mias if s.get("is_primary")), ids[0] if ids else None)
    prioridad = "importante" if data.kind == "faltante" else data.priority
    n = await _crear(db, kind=data.kind, message=data.message, user_id=actor.id, priority=prioridad,
                     product_id=data.product_id, section_id=seccion)
    destino = " y ".join(DESTINOS[data.kind])
    await registrar_auditoria(
        db, user_id=actor.id, action="notify", entity_type="supply_notice", entity_id=n.id,
        new_values={"tipo": data.kind, "producto": producto.name if producto else None, "mensaje": n.message},
        description=(f"{actor.full_name} avisó a {destino} que {ETIQUETAS[data.kind]}"
                     + (f": «{producto.name}»" if producto else "") + f". {n.message}"),
        section_id=seccion,
    )
    return (await _filas(db, [n], actor))[0]


async def crear_factura(db: AsyncSession, invoice: PurchaseInvoice, order_number: str | None, user_id: uuid.UUID) -> None:
    """Aviso automático al subir una factura (lo llama invoice_service)."""
    quien = await nombre_usuario(db, user_id)
    msg = (f"{quien} subió la factura {invoice.invoice_number or invoice.file_name}"
           + (f" del pedido {order_number}" if order_number else "") + (f". Nota: {invoice.notes}" if invoice.notes else "."))
    await _crear(db, kind="factura", message=msg, user_id=user_id, purchase_order_id=invoice.purchase_order_id,
                 invoice_id=invoice.id)


async def notificar_bacteriologos_factura(db: AsyncSession, invoice: PurchaseInvoice,
                                          order: PurchaseOrder, user_id: uuid.UUID) -> None:
    """Al subir factura de un pedido recibido, avisa a cada bacteriólogo qué reactivos le llegaron
    para que registre el ingreso en su Kardex (flujo de Jair: «les paso las facturas y ellos los
    ingresan al Kardex»)."""
    items = (await db.execute(
        select(PurchaseOrderItem.quantity_received, Product.name, Product.section_id)
        .join(Product, Product.id == PurchaseOrderItem.product_id)
        .where(PurchaseOrderItem.order_id == order.id, PurchaseOrderItem.quantity_received > 0)
    )).all()
    if not items:
        return

    por_seccion: dict[int, list[str]] = {}
    for qty, nombre, sec_id in items:
        if sec_id is not None:
            por_seccion.setdefault(sec_id, []).append(f"- {nombre} ({qty:g})")

    if not por_seccion:
        return

    secciones = dict((await db.execute(
        select(LabSection.id, LabSection.name).where(LabSection.id.in_(por_seccion.keys()))
    )).all())

    bacteriologos = (await db.execute(
        select(BacteriologistSection.user_id, BacteriologistSection.section_id)
        .where(BacteriologistSection.section_id.in_(por_seccion.keys()))
    )).all()

    por_usuario: dict[uuid.UUID, list[int]] = {}
    for uid, sid in bacteriologos:
        por_usuario.setdefault(uid, []).append(sid)

    quien = await nombre_usuario(db, user_id)
    factura_ref = invoice.invoice_number or invoice.file_name
    for sec_id, lineas in por_seccion.items():
        sec_name = secciones.get(sec_id, "Sección")
        detalle = "\n".join(lineas)
        msg = (f"{quien} subió la factura {factura_ref} del pedido {order.order_number}. "
               f"Llegaron reactivos para {sec_name}, registra el ingreso en tu Kardex:\n{detalle}")
        n = SupplyNotice(
            kind="factura_bacteriologo", priority="importante",
            target_roles=["bacteriologo"], message=msg.strip(),
            section_id=sec_id, purchase_order_id=order.id, invoice_id=invoice.id,
            created_by=user_id,
        )
        db.add(n)
    await db.flush()


async def enviar_factura_a_bacteriologo(db: AsyncSession, invoice_id: int, bacteriologo_id: uuid.UUID,
                                        actor: User) -> dict:
    """Jair envía manualmente una factura a un bacteriólogo desde la supervisión de Kardex."""
    invoice = await db.get(PurchaseInvoice, invoice_id)
    if invoice is None:
        raise NotFoundError("Factura no encontrada")
    bact = await db.get(User, bacteriologo_id)
    if bact is None or bact.role != "bacteriologo":
        raise BusinessRuleError("El destinatario debe ser un bacteriólogo")

    secs = await secciones_de(db, bacteriologo_id)
    sec_names = ", ".join(s["name"] for s in secs) if secs else "sus secciones"
    sec_id = secs[0]["id"] if secs else None

    factura_ref = invoice.invoice_number or invoice.file_name
    order_number = None
    if invoice.purchase_order_id:
        order_number = await db.scalar(
            select(PurchaseOrder.order_number).where(PurchaseOrder.id == invoice.purchase_order_id))

    msg = (f"{actor.full_name} te envió la factura {factura_ref}"
           + (f" del pedido {order_number}" if order_number else "")
           + f". Revísala y registra el ingreso en tu Kardex ({sec_names}).")
    n = SupplyNotice(
        kind="factura_bacteriologo", priority="importante",
        target_roles=["bacteriologo"], message=msg.strip(),
        section_id=sec_id, purchase_order_id=invoice.purchase_order_id,
        invoice_id=invoice.id, created_by=actor.id,
    )
    db.add(n)
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="notify", entity_type="supply_notice", entity_id=n.id,
        new_values={"factura": factura_ref, "bacteriologo": bact.full_name},
        description=f"{actor.full_name} envió la factura {factura_ref} a {bact.full_name} para ingreso en Kardex",
    )
    return (await _filas(db, [n], actor))[0]


async def crear_pedido_aprobacion(db: AsyncSession, order_id: int, order_number: str,
                                  supplier_name: str, total: float, user_id: uuid.UUID) -> None:
    """Aviso automático a coordinación cuando alguien envía un pedido a aprobación."""
    quien = await nombre_usuario(db, user_id)
    total_fmt = "$" + f"{total:,.0f}".replace(",", ".")
    msg = (f"{quien} envió a aprobación el pedido {order_number} de {supplier_name}"
           f" por {total_fmt}. Revisa y aprueba o rechaza desde Pedidos.")
    await _crear(db, kind="pedido_aprobacion", message=msg, user_id=user_id, priority="importante",
                 purchase_order_id=order_id)


async def cerrar_avisos_pedido(db: AsyncSession, order_id: int, motivo: str) -> None:
    """Cierra automáticamente los avisos abiertos de tipo pedido_aprobacion cuando se cancela o rechaza el pedido."""
    from sqlalchemy import update
    from app.utils.dates import ahora_utc
    await db.execute(
        update(SupplyNotice)
        .where(
            SupplyNotice.purchase_order_id == order_id,
            SupplyNotice.kind == "pedido_aprobacion",
            SupplyNotice.status == "abierto",
        )
        .values(status="atendido", response=motivo, attended_at=ahora_utc())
    )

async def _abierto(db: AsyncSession, notice_id: int, actor: User) -> SupplyNotice:
    n = await db.get(SupplyNotice, notice_id)
    if n is None:
        raise NotFoundError("Aviso no encontrado")
    if n.status != "abierto":
        raise ConflictError("El aviso ya fue atendido")
    if not _puede_atender(n, actor):
        raise PermissionDeniedError("Este aviso no es para tu rol")
    return n


async def atender(db: AsyncSession, notice_id: int, response: str | None, actor: User) -> dict:
    n = await _abierto(db, notice_id, actor)
    n.status, n.attended_by, n.attended_at = "atendido", actor.id, ahora_utc()
    n.response = (response or "").strip() or None
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="attend", entity_type="supply_notice", entity_id=n.id,
        new_values={"respuesta": n.response},
        description=f"{actor.full_name} atendió el aviso #{n.id} ({ETIQUETAS.get(n.kind, n.kind)})"
                    + (f": {n.response}" if n.response else ""),
        section_id=n.section_id,
    )
    return (await _filas(db, [n], actor))[0]


async def escalar(db: AsyncSession, notice_id: int, message: str, actor: User) -> dict:
    """La bodega pasa a coordinación y estadística un «se está acabando» del bacteriólogo."""
    n = await _abierto(db, notice_id, actor)
    if n.kind != "por_agotarse" or actor.role not in QUIEN_CREA["faltante"]:
        raise BusinessRuleError("Solo la bodega escala un aviso de «se está acabando»")
    nuevo = await _crear(db, kind="faltante", message=message, user_id=actor.id, priority="importante",
                         product_id=n.product_id, section_id=n.section_id, parent_id=n.id)
    n.status, n.attended_by, n.attended_at = "atendido", actor.id, ahora_utc()
    n.response = "Pasado a coordinación y estadística para pedir"
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="notify", entity_type="supply_notice", entity_id=nuevo.id,
        new_values={"tipo": "faltante", "de_aviso": n.id, "mensaje": nuevo.message},
        description=f"{actor.full_name} pasó a coordinación y estadística el aviso #{n.id}: {nuevo.message}",
        section_id=n.section_id,
    )
    return (await _filas(db, [nuevo], actor))[0]
