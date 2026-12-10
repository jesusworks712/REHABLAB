"""Solicitudes de reactivos e insumos del bacteriólogo a la bodega (migración 014).

Entrevista con Jair (bodega, dic. 2026): hoy los bacteriólogos sacan de las neveras sin avisar;
el sistema debe avisarle para que él entregue (por caja completa, cada sección la suya). Lo que se
entrega se gasta: no hay devoluciones.

Flujo: el bacteriólogo solicita (pendiente) → la bodega entrega o rechaza con motivo; quien pidió
puede cancelarla mientras esté pendiente. Al entregar, cada cantidad sale de un lote concreto (la
pantalla sugiere FEFO) y queda:
- una SALIDA de inventario (es el consumo real de la sección: la usa la conciliación mensual), y
- un INGRESO en el Kardex del bacteriólogo (así su Kardex arranca con lo que de verdad recibió).
Se puede entregar menos de lo pedido (lo que haya); lo que falte se pide en otra solicitud.
"""

from collections import defaultdict

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.inventory import InventoryMovement
from app.models.lab import KardexEntry, ReagentRequest, ReagentRequestDelivery, ReagentRequestItem
from app.models.lot import Lot
from app.models.product import LabSection, MeasurementUnit, Product, Warehouse
from app.models.user import User
from app.schemas.lab import DeliverIn, RequestCreate
from app.services import alert_service, inventory_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.services.kardex_service import secciones_de
from app.services.period_service import verificar_periodo_abierto
from app.utils.dates import ahora_utc, hoy_bogota

ENTREGAN = ("admin", "coordinador", "auxiliar")
ESTADOS = ("pendiente", "entregada", "rechazada", "cancelada")


def numero(request_id: int) -> str:
    return f"SOL-{request_id:04d}"


def _q(v) -> str:
    return f"{float(v):,.2f}".rstrip("0").rstrip(".").replace(",", "_").replace(".", ",").replace("_", ".")


async def _cargar(db: AsyncSession, request_id: int, bloquear: bool = False) -> ReagentRequest:
    q = (select(ReagentRequest).where(ReagentRequest.id == request_id)
         .options(selectinload(ReagentRequest.items).selectinload(ReagentRequestItem.deliveries)))
    if bloquear:
        q = q.with_for_update(of=ReagentRequest)
    r = (await db.execute(q)).scalar_one_or_none()
    if r is None:
        raise NotFoundError("Solicitud no encontrada")
    return r


def _puede_ver(actor: User, r: ReagentRequest) -> bool:
    return actor.role != "bacteriologo" or r.requested_by == actor.id


async def _lotes_sugeridos(db: AsyncSession, product_ids: list[int]) -> dict[int, list[dict]]:
    """Lotes con saldo y sin vencer de cada producto, en orden FEFO (primero el que vence antes)."""
    if not product_ids:
        return {}
    hoy = hoy_bogota()
    wh = dict((await db.execute(select(Warehouse.id, Warehouse.name))).all())
    rows = (await db.execute(
        select(Lot).where(Lot.product_id.in_(product_ids), Lot.status == "disponible",
                          Lot.current_quantity > 0, Lot.expiry_date >= hoy)
        .order_by(Lot.product_id, Lot.expiry_date, Lot.id)
    )).scalars()
    out: dict[int, list[dict]] = defaultdict(list)
    for lot in rows:
        out[lot.product_id].append({
            "lot_id": lot.id, "lot_number": lot.lot_number, "expiry_date": lot.expiry_date,
            "days_to_expiry": (lot.expiry_date - hoy).days, "available": float(lot.current_quantity),
            "warehouse_id": lot.warehouse_id, "warehouse": wh.get(lot.warehouse_id),
        })
    return out


async def _serializar(db: AsyncSession, solicitudes: list[ReagentRequest], con_lotes: bool = False) -> list[dict]:
    if not solicitudes:
        return []
    pids = {i.product_id for r in solicitudes for i in r.items}
    productos = {p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_(pids)))).all()}
    unidades = dict((await db.execute(select(MeasurementUnit.id, MeasurementUnit.abbreviation))).all())
    secciones = dict((await db.execute(select(LabSection.id, LabSection.name))).all())
    uids = {u for r in solicitudes for u in (r.requested_by, r.resolved_by) if u}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all()) if uids else {}
    lot_ids = {d.lot_id for r in solicitudes for i in r.items for d in i.deliveries}
    lotes = dict((await db.execute(select(Lot.id, Lot.lot_number).where(Lot.id.in_(lot_ids)))).all()) if lot_ids else {}
    sugeridos = await _lotes_sugeridos(db, list(pids)) if con_lotes else {}

    out = []
    for r in solicitudes:
        items = []
        for i in r.items:
            p = productos.get(i.product_id)
            items.append({
                "id": i.id, "product_id": i.product_id, "product_name": p.name if p else None,
                "product_code": p.internal_code if p else None,
                "unit": unidades.get(p.unit_id) if p and p.unit_id else None,
                "units_per_presentation": float(p.units_per_presentation) if p and p.units_per_presentation else None,
                "section": secciones.get(p.section_id) if p else None,
                "quantity": float(i.quantity), "delivered_quantity": float(i.delivered_quantity),
                "deliveries": [{"lot_id": d.lot_id, "lot_number": lotes.get(d.lot_id), "quantity": float(d.quantity)}
                               for d in i.deliveries],
                **({"lots": sugeridos.get(i.product_id, [])} if con_lotes else {}),
            })
        out.append({
            "id": r.id, "number": numero(r.id), "status": r.status, "notes": r.notes,
            "requested_by_id": str(r.requested_by), "requested_by": nombres.get(r.requested_by),
            "section_id": r.section_id, "section": secciones.get(r.section_id),
            "created_at": r.created_at, "resolved_at": r.resolved_at,
            "resolved_by": nombres.get(r.resolved_by), "resolution_notes": r.resolution_notes,
            "items": items,
        })
    return out


async def listar(db: AsyncSession, actor: User, status: str | None = None, solo_mias: bool = False,
                 limit: int = 200) -> list[dict]:
    q = (select(ReagentRequest)
         .options(selectinload(ReagentRequest.items).selectinload(ReagentRequestItem.deliveries))
         .order_by(ReagentRequest.created_at.desc()).limit(limit))
    if status:
        q = q.where(ReagentRequest.status == status)
    if solo_mias or actor.role == "bacteriologo":
        q = q.where(ReagentRequest.requested_by == actor.id)
    if status == "pendiente":  # las pendientes, la más antigua primero (orden de atención)
        q = q.order_by(None).order_by(ReagentRequest.created_at)
    return await _serializar(db, list((await db.execute(q)).scalars().unique()))


async def obtener(db: AsyncSession, request_id: int, actor: User) -> dict:
    r = await _cargar(db, request_id)
    if not _puede_ver(actor, r):
        raise NotFoundError("Solicitud no encontrada")
    con_lotes = r.status == "pendiente" and actor.role in ENTREGAN
    return (await _serializar(db, [r], con_lotes=con_lotes))[0]


async def pendientes(db: AsyncSession, actor: User) -> dict:
    """Cuántas solicitudes esperan entrega (para el aviso del menú). El bacteriólogo: las suyas."""
    q = select(func.count()).select_from(ReagentRequest).where(ReagentRequest.status == "pendiente")
    if actor.role == "bacteriologo":
        q = q.where(ReagentRequest.requested_by == actor.id)
    return {"pending": int(await db.scalar(q) or 0)}


async def crear(db: AsyncSession, data: RequestCreate, actor: User) -> dict:
    productos = {p.id: p for p in (await db.scalars(
        select(Product).where(Product.id.in_([i.product_id for i in data.items])))).all()}
    faltan = [i.product_id for i in data.items if i.product_id not in productos or not productos[i.product_id].is_active]
    if faltan:
        raise BusinessRuleError("Hay productos que no existen o están inactivos en la solicitud")
    seccion_id = None
    if actor.role == "bacteriologo":
        mias = await secciones_de(db, actor.id)
        ids = {s["id"] for s in mias}
        if not ids:
            raise BusinessRuleError("No tienes secciones asignadas: pide a coordinación que te las asigne")
        # section_id=None = bodega general; cualquier bacteriólogo puede pedirlo
        ajenos = [productos[i.product_id].name for i in data.items
                  if productos[i.product_id].section_id is not None
                  and productos[i.product_id].section_id not in ids]
        if ajenos:
            raise BusinessRuleError("Estos productos no son de tus secciones: " + ", ".join(f"«{n}»" for n in ajenos))
        seccion_id = next((s["id"] for s in mias if s["is_primary"]), mias[0]["id"])
    secciones_items = {productos[i.product_id].section_id for i in data.items}
    if len(secciones_items) == 1 and None not in secciones_items:
        seccion_id = secciones_items.pop()  # todo de una sola sección: esa

    r = ReagentRequest(requested_by=actor.id, section_id=seccion_id, notes=data.notes,
                       items=[ReagentRequestItem(product_id=i.product_id, quantity=i.quantity) for i in data.items])
    db.add(r)
    await db.flush()
    detalle = "; ".join(f"{_q(i.quantity)} de «{productos[i.product_id].name}»" for i in data.items)
    await registrar_auditoria(
        db, user_id=actor.id, action="create", entity_type="reagent_request", entity_id=r.id,
        new_values=data.model_dump(),
        description=f"{await nombre_usuario(db, actor.id)} solicitó a la bodega ({numero(r.id)}): {detalle}.",
        event_type="solicitud", target_role="auxiliar", section_id=seccion_id,
    )
    return await obtener(db, r.id, actor)


async def cancelar(db: AsyncSession, request_id: int, actor: User) -> dict:
    r = await _cargar(db, request_id, bloquear=True)
    if r.requested_by != actor.id and actor.role not in ("admin", "coordinador"):
        raise BusinessRuleError("Solo quien hizo la solicitud (o coordinación) puede cancelarla")
    if r.status != "pendiente":
        raise ConflictError(f"La solicitud ya está {r.status}")
    r.status, r.resolved_by, r.resolved_at = "cancelada", actor.id, ahora_utc()
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="cancel", entity_type="reagent_request", entity_id=r.id,
        old_values={"status": "pendiente"}, new_values={"status": "cancelada"},
        description=f"{await nombre_usuario(db, actor.id)} canceló la solicitud {numero(r.id)}.",
    )
    return await obtener(db, r.id, actor)


async def rechazar(db: AsyncSession, request_id: int, motivo: str, actor: User) -> dict:
    r = await _cargar(db, request_id, bloquear=True)
    if r.status != "pendiente":
        raise ConflictError(f"La solicitud ya está {r.status}")
    r.status, r.resolved_by, r.resolved_at, r.resolution_notes = "rechazada", actor.id, ahora_utc(), motivo
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="reject", entity_type="reagent_request", entity_id=r.id,
        old_values={"status": "pendiente"}, new_values={"status": "rechazada", "motivo": motivo},
        description=(f"{await nombre_usuario(db, actor.id)} no entregó la solicitud {numero(r.id)} "
                     f"de {await nombre_usuario(db, r.requested_by)}. Motivo: {motivo}"),
        event_type="devolucion", target_user_id=r.requested_by, section_id=r.section_id,
    )
    return await obtener(db, r.id, actor)


async def entregar(db: AsyncSession, request_id: int, data: DeliverIn, actor: User) -> dict:
    hoy = hoy_bogota()
    await verificar_periodo_abierto(db, hoy, "entregar reactivos")
    r = await _cargar(db, request_id, bloquear=True)
    if r.status != "pendiente":
        raise ConflictError(f"La solicitud ya está {r.status}")
    items = {i.id: i for i in r.items}
    solicitante = await db.get(User, r.requested_by)
    con_kardex = solicitante is not None and solicitante.role == "bacteriologo"

    # Validar todo antes de mover nada (todo o nada)
    por_item: dict[int, float] = defaultdict(float)
    por_lote: dict[int, float] = defaultdict(float)
    lotes: dict[int, Lot] = {}
    for ln in data.lines:
        item = items.get(ln.item_id)
        if item is None:
            raise BusinessRuleError("Una línea de la entrega no corresponde a esta solicitud")
        if ln.lot_id not in lotes:
            lot = (await db.execute(select(Lot).where(Lot.id == ln.lot_id).with_for_update())).scalar_one_or_none()
            if lot is None:
                raise NotFoundError("Lote no encontrado")
            lotes[ln.lot_id] = lot
        lot = lotes[ln.lot_id]
        if lot.product_id != item.product_id:
            raise BusinessRuleError(f"El lote {lot.lot_number} no es del producto solicitado")
        if lot.status != "disponible" or lot.expiry_date < hoy:
            raise BusinessRuleError(f"El lote {lot.lot_number} está vencido o no disponible: no se puede entregar")
        por_item[item.id] += ln.quantity
        por_lote[lot.id] += ln.quantity
    for lot_id, cant in por_lote.items():
        lot = lotes[lot_id]
        if cant > float(lot.current_quantity) + 1e-9:
            raise BusinessRuleError(f"El lote {lot.lot_number} tiene {_q(lot.current_quantity)}: no alcanza para entregar {_q(cant)}")
    productos = {p.id: p for p in (await db.scalars(select(Product).where(Product.id.in_([i.product_id for i in r.items])))).all()}
    for item_id, cant in por_item.items():
        item = items[item_id]
        if cant > float(item.quantity) + 1e-9:
            raise BusinessRuleError(
                f"Se pidieron {_q(item.quantity)} de «{productos[item.product_id].name}»: no se pueden entregar {_q(cant)}")

    referencia = numero(r.id)
    for ln in data.lines:
        item, lot = items[ln.item_id], lotes[ln.lot_id]
        lot.current_quantity = float(lot.current_quantity) - ln.quantity
        if float(lot.current_quantity) <= 1e-9:
            lot.current_quantity = 0
            lot.status = "agotado"
        mov = InventoryMovement(
            lot_id=lot.id, movement_type="salida", quantity=ln.quantity, unit_cost_at_movement=lot.unit_cost,
            reason=f"Entrega a {solicitante.full_name if solicitante else 'bacteriólogo'}", reference_document=referencia,
            warehouse_id=lot.warehouse_id, created_by=actor.id,
        )
        db.add(mov)
        kardex = None
        if con_kardex:
            kardex = KardexEntry(
                user_id=r.requested_by, product_id=item.product_id, lot_id=lot.id, entry_date=hoy,
                entry_type="ingreso", quantity=ln.quantity, section_id=productos[item.product_id].section_id,
                notes=f"Entregado por la bodega ({referencia})", created_by=actor.id,
            )
            db.add(kardex)
        await db.flush()
        item.delivered_quantity = float(item.delivered_quantity) + ln.quantity
        db.add(ReagentRequestDelivery(item_id=item.id, lot_id=lot.id, quantity=ln.quantity, movement_id=mov.id,
                                      kardex_entry_id=kardex.id if kardex else None))

    r.status, r.resolved_by, r.resolved_at, r.resolution_notes = "entregada", actor.id, ahora_utc(), data.notes
    await db.flush()

    entregado = "; ".join(f"{_q(c)} de «{productos[items[i].product_id].name}»" for i, c in por_item.items())
    incompletos = [productos[i.product_id].name for i in r.items if float(i.delivered_quantity) + 1e-9 < float(i.quantity)]
    await registrar_auditoria(
        db, user_id=actor.id, action="deliver", entity_type="reagent_request", entity_id=r.id,
        old_values={"status": "pendiente"},
        new_values={"status": "entregada", "lineas": [ln.model_dump() for ln in data.lines]},
        description=(f"{await nombre_usuario(db, actor.id)} entregó a {solicitante.full_name if solicitante else 'el solicitante'} "
                     f"la solicitud {referencia}: {entregado}."
                     + (f" Entrega incompleta de: {', '.join(incompletos)}." if incompletos else "")),
        event_type="entrega", target_user_id=r.requested_by, section_id=r.section_id,
    )
    await inventory_service.refrescar_stock(db)
    try:
        async with db.begin_nested():
            await alert_service.generar_alertas_stock_minimo(db)
    except Exception:  # noqa: BLE001 — se regeneran al iniciar la API o con POST /alerts/generate
        pass
    return await obtener(db, r.id, actor)
