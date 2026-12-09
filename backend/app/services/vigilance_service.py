"""Reactivovigilancia (migración 016; Dra. Pilar, dic. 2026).

Registro de incidentes, eventos adversos y fallas de calidad con reactivos de diagnóstico in vitro,
para el informe a la Secretaría de Salud y al INVIMA (Resolución 2013 de 2020 y lineamientos del
Programa Nacional de Reactivovigilancia). La responsable la fija Configuración → Parámetros
(`reactivovigilancia_responsable`; hoy Aura).

- Registran: admin, coordinación, bacteriólogos y bodega (quien detecta el problema).
- Gestionan (análisis, reporte, cierre): admin, coordinación y la responsable.
- Ven: además gerencia y auditoría.
NUNCA se guardan datos de pacientes: solo si el evento afectó resultados entregados (sí/no).
El formato oficial del reporte (FOREIA) aún no está confirmado con el laboratorio: el Excel del
período sirve de soporte y de «reporte en cero» cuando no hubo eventos.
"""

import uuid
from datetime import date

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lab import ReagentVigilanceEvent
from app.models.lot import Lot
from app.models.product import LabSection, Product
from app.models.supplier import Supplier
from app.models.user import User
from app.services import kardex_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, NotFoundError
from app.utils.dates import ahora_utc, hoy_bogota
from app.utils.excel import Col, Report, Sheet

REGISTRAN = ("admin", "coordinador", "bacteriologo", "auxiliar")
GESTIONAN = ("admin", "coordinador")  # + la responsable configurada
VEN = REGISTRAN + ("gerencia", "auditor")
TIPOS = {"incidente": "Incidente", "evento_adverso": "Evento adverso", "falla_calidad": "Falla de calidad"}
GRAVEDAD = {"no_serio": "No serio", "serio": "Serio"}
ESTADOS = {"abierto": "Abierto", "en_analisis": "En análisis", "reportado": "Reportado", "cerrado": "Cerrado"}
# Transiciones permitidas
SIGUIENTE = {"abierto": ("en_analisis", "reportado", "cerrado"), "en_analisis": ("reportado", "cerrado"),
             "reportado": ("cerrado",), "cerrado": ()}


async def responsable(db: AsyncSession) -> uuid.UUID | None:
    v = (await db.execute(text("SELECT value FROM system_config WHERE key = 'reactivovigilancia_responsable'"))).scalar()
    try:
        return uuid.UUID(v) if v else None
    except ValueError:
        return None


async def puede_gestionar(db: AsyncSession, actor: User) -> bool:
    return actor.role in GESTIONAN or actor.id == await responsable(db)


async def _siguiente_codigo(db: AsyncSession) -> str:
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext('rehablab_vigilance_code'))"))
    prefijo = f"RV-{hoy_bogota().year}-"
    ultimo = (await db.execute(select(func.max(ReagentVigilanceEvent.code))
                               .where(ReagentVigilanceEvent.code.like(prefijo + "%")))).scalar()
    n = int(ultimo.rsplit("-", 1)[1]) + 1 if ultimo else 1
    return f"{prefijo}{n:03d}"


async def _serializar(db: AsyncSession, eventos: list[ReagentVigilanceEvent]) -> list[dict]:
    if not eventos:
        return []
    uids = {u for e in eventos for u in (e.detected_by, e.created_by, e.closed_by) if u}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all()) if uids else {}
    secciones = dict((await db.execute(select(LabSection.id, LabSection.name))).all())
    sids = {e.supplier_id for e in eventos if e.supplier_id}
    proveedores = dict((await db.execute(select(Supplier.id, Supplier.business_name)
                                         .where(Supplier.id.in_(sids)))).all()) if sids else {}
    return [{
        "id": e.id, "code": e.code, "event_date": e.event_date,
        "detected_by_id": str(e.detected_by) if e.detected_by else None, "detected_by": nombres.get(e.detected_by),
        "product_id": e.product_id, "product_name": e.product_name, "lot_id": e.lot_id, "lot_number": e.lot_number,
        "expiry_date": e.expiry_date, "invima_registry": e.invima_registry, "brand": e.brand,
        "supplier_id": e.supplier_id, "supplier": proveedores.get(e.supplier_id),
        "section_id": e.section_id, "section": secciones.get(e.section_id),
        "event_kind": e.event_kind, "event_kind_label": TIPOS.get(e.event_kind, e.event_kind),
        "severity": e.severity, "severity_label": GRAVEDAD.get(e.severity, e.severity),
        "description": e.description, "affected_results": e.affected_results, "actions_taken": e.actions_taken,
        "analysis": e.analysis, "status": e.status, "status_label": ESTADOS.get(e.status, e.status),
        "reported_invima_at": e.reported_invima_at, "invima_reference": e.invima_reference,
        "reported_secretaria_at": e.reported_secretaria_at, "secretaria_reference": e.secretaria_reference,
        "closed_at": e.closed_at, "closed_by": nombres.get(e.closed_by),
        "created_by": nombres.get(e.created_by), "created_at": e.created_at,
    } for e in eventos]


async def _cargar(db: AsyncSession, event_id: int) -> ReagentVigilanceEvent:
    e = await db.get(ReagentVigilanceEvent, event_id, with_for_update=True)
    if e is None:
        raise NotFoundError("Evento de reactivovigilancia no encontrado")
    return e


async def listar(db: AsyncSession, desde: date | None = None, hasta: date | None = None,
                 status: str | None = None) -> dict:
    q = select(ReagentVigilanceEvent).order_by(ReagentVigilanceEvent.event_date.desc(), ReagentVigilanceEvent.id.desc())
    if desde:
        q = q.where(ReagentVigilanceEvent.event_date >= desde)
    if hasta:
        q = q.where(ReagentVigilanceEvent.event_date <= hasta)
    if status:
        q = q.where(ReagentVigilanceEvent.status == status)
    eventos = list((await db.execute(q.limit(500))).scalars())
    resp = await responsable(db)
    return {"responsible_id": str(resp) if resp else None,
            "responsible": await nombre_usuario(db, resp) if resp else None,
            "events": await _serializar(db, eventos)}


async def detalle(db: AsyncSession, event_id: int) -> dict:
    e = await db.get(ReagentVigilanceEvent, event_id)
    if e is None:
        raise NotFoundError("Evento de reactivovigilancia no encontrado")
    return (await _serializar(db, [e]))[0]


async def crear(db: AsyncSession, actor: User, data: dict) -> dict:
    if data["event_date"] > hoy_bogota():
        raise BusinessRuleError("La fecha del evento no puede ser futura")
    if data["event_kind"] not in TIPOS or data["severity"] not in GRAVEDAD:
        raise BusinessRuleError("Tipo o gravedad no válidos")
    producto = await db.get(Product, data["product_id"]) if data.get("product_id") else None
    if data.get("product_id") and producto is None:
        raise NotFoundError("Producto no encontrado")
    lote = await db.get(Lot, data["lot_id"]) if data.get("lot_id") else None
    if data.get("lot_id") and (lote is None or (producto and lote.product_id != producto.id)):
        raise BusinessRuleError("El lote no corresponde al producto")
    nombre = (producto.name if producto else (data.get("product_name") or "").strip())
    if not nombre:
        raise BusinessRuleError("Indique el reactivo (del catálogo o escrito)")
    seccion = data.get("section_id") or (producto.section_id if producto else None)
    if actor.role == "bacteriologo" and seccion is None:
        propias = await kardex_service.secciones_de(db, actor.id)
        seccion = propias[0]["id"] if propias else None
    e = ReagentVigilanceEvent(
        code=await _siguiente_codigo(db), event_date=data["event_date"], detected_by=actor.id,
        product_id=producto.id if producto else None, product_name=nombre[:300],
        lot_id=lote.id if lote else None,
        lot_number=(lote.lot_number if lote else (data.get("lot_number") or "").strip() or None),
        expiry_date=lote.expiry_date if lote else data.get("expiry_date"),
        invima_registry=(data.get("invima_registry") or (producto.invima_registry if producto else None) or None),
        brand=(data.get("brand") or (producto.brand if producto else None) or None),
        supplier_id=data.get("supplier_id") or (lote.supplier_id if lote else None),
        section_id=seccion, event_kind=data["event_kind"], severity=data["severity"],
        description=data["description"].strip(), affected_results=bool(data.get("affected_results")),
        actions_taken=(data.get("actions_taken") or "").strip() or None, status="abierto", created_by=actor.id,
    )
    db.add(e)
    await db.flush()
    resp = await responsable(db)
    await registrar_auditoria(
        db, user_id=actor.id, action="create", entity_type="reagent_vigilance", entity_id=e.id,
        new_values={"code": e.code, "product": nombre, "lot": e.lot_number, "kind": e.event_kind, "severity": e.severity},
        description=(f"{await nombre_usuario(db, actor.id)} registró el evento de reactivovigilancia {e.code} "
                     f"({TIPOS[e.event_kind].lower()}, {GRAVEDAD[e.severity].lower()}) con {nombre}"
                     f"{f', lote {e.lot_number}' if e.lot_number else ''}."),
        event_type="incidente", target_user_id=resp, target_role=None if resp else "coordinador", section_id=seccion,
    )
    return await detalle(db, e.id)


async def actualizar(db: AsyncSession, actor: User, event_id: int, data: dict) -> dict:
    """Análisis, acciones, reporte a INVIMA/Secretaría y cambio de estado (responsable o coordinación)."""
    if not await puede_gestionar(db, actor):
        raise BusinessRuleError("Solo la responsable de reactivovigilancia o coordinación gestiona el evento")
    e = await _cargar(db, event_id)
    if e.status == "cerrado":
        raise BusinessRuleError("El evento está cerrado")
    antes = {"status": e.status}
    for campo in ("analysis", "actions_taken", "invima_reference", "secretaria_reference"):
        if campo in data and data[campo] is not None:
            setattr(e, campo, data[campo].strip() or None)
    for campo in ("reported_invima_at", "reported_secretaria_at"):
        if data.get(campo):
            if data[campo] > hoy_bogota():
                raise BusinessRuleError("La fecha de reporte no puede ser futura")
            setattr(e, campo, data[campo])
    if data.get("severity") in GRAVEDAD:
        e.severity = data["severity"]
    nuevo = data.get("status")
    if nuevo and nuevo != e.status:
        if nuevo not in SIGUIENTE.get(e.status, ()):
            raise BusinessRuleError(f"No se puede pasar de «{ESTADOS[e.status]}» a «{ESTADOS.get(nuevo, nuevo)}»")
        if nuevo == "reportado" and not (e.reported_invima_at or e.reported_secretaria_at):
            raise BusinessRuleError("Para marcarlo como reportado escriba la fecha de reporte al INVIMA o a la Secretaría")
        if nuevo == "cerrado" and not (e.analysis or "").strip():
            raise BusinessRuleError("Para cerrar el evento escriba el análisis")
        if nuevo == "cerrado" and e.severity == "serio" and not e.reported_invima_at:
            raise BusinessRuleError("Un evento serio se reporta al INVIMA antes de cerrarlo")
        e.status = nuevo
        if nuevo == "cerrado":
            e.closed_at, e.closed_by = ahora_utc(), actor.id
    e.updated_at = ahora_utc()
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor.id, action="resolve" if e.status == "cerrado" else "update",
        entity_type="reagent_vigilance", entity_id=e.id, old_values=antes, new_values={"status": e.status},
        description=(f"{await nombre_usuario(db, actor.id)} actualizó el evento {e.code}"
                     + (f": {ESTADOS[antes['status']]} → {ESTADOS[e.status]}." if antes["status"] != e.status else ".")),
        event_type="resolucion" if e.status == "cerrado" else None,
        target_user_id=e.detected_by if e.status == "cerrado" else None, section_id=e.section_id,
    )
    return await detalle(db, e.id)


async def reporte(db: AsyncSession, desde: date, hasta: date) -> Report:
    data = await listar(db, desde, hasta)
    filas = [{**x, "results": "Sí" if x["affected_results"] else "No"} for x in data["events"]]
    filas.sort(key=lambda x: (x["event_date"], x["code"]))
    periodo = f"{desde.strftime('%d/%m/%Y')} a {hasta.strftime('%d/%m/%Y')}"
    notas = ["Sin datos de pacientes: solo se indica si el evento afectó resultados entregados.",
             "Formato de soporte interno; el reporte oficial se diligencia en el formato del INVIMA / Secretaría de Salud."]
    if not filas:
        notas.insert(0, f"REPORTE EN CERO: no se presentaron eventos ni incidentes con reactivos de diagnóstico "
                        f"in vitro en el período {periodo}.")
    return Report(
        title="Reactivovigilancia — eventos e incidentes",
        filename=f"reactivovigilancia_{desde.isoformat()}_{hasta.isoformat()}.xlsx",
        filters=[f"Período: {periodo}", f"Responsable: {data['responsible'] or 'sin asignar'}"],
        sheets=[Sheet(
            name="Eventos",
            columns=[Col("Código", "code", width=13), Col("Fecha", "event_date", "date", width=11),
                     Col("Tipo", "event_kind_label", width=16), Col("Gravedad", "severity_label", width=10),
                     Col("Reactivo", "product_name", width=36), Col("Lote", "lot_number", width=14),
                     Col("Vence", "expiry_date", "date", width=11), Col("Registro INVIMA", "invima_registry", width=18),
                     Col("Marca", "brand", width=14), Col("Proveedor", "supplier", width=22),
                     Col("Sección", "section", width=16), Col("Descripción", "description", width=44),
                     Col("¿Afectó resultados?", "results", width=11), Col("Acciones", "actions_taken", width=34),
                     Col("Análisis", "analysis", width=34), Col("Estado", "status_label", width=12),
                     Col("Reporte INVIMA", "reported_invima_at", "date", width=12),
                     Col("Radicado INVIMA", "invima_reference", width=16),
                     Col("Reporte Secretaría", "reported_secretaria_at", "date", width=12),
                     Col("Radicado Secretaría", "secretaria_reference", width=16),
                     Col("Detectó", "detected_by", width=20)],
            rows=filas, notes=notas,
            empty_message=f"Reporte en cero: sin eventos en el período {periodo}.",
        )],
    )
