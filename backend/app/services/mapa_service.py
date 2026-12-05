"""Mapa de actividad (capa B): interacciones reales entre personas o roles, desde la auditoría.

- Solo cuentan los eventos de flujo (audit_log.event_type con destinatario: target_user_id o
  target_role). La agregación se hace en SQL (GROUP BY), nunca sobre todos los registros.
- agrupar="rol": los nodos son roles y en la respuesta NO sale ningún nombre ni id de persona.
- agrupar="persona": solo para ROLES_MAPA_PERSONAS (admin, auditor); un destinatario que es un
  rol (p. ej. "a coordinación") queda como nodo de rol.
- El auxiliar de bodega solo ve los flujos en los que participa (él o su rol).
- Pendientes: de las tablas de cada flujo (pedidos por aprobar, traslados por confirmar,
  incidentes abiertos), no de la auditoría.
- Sin productividad, tiempos ni comparaciones entre personas: solo cuántos eventos fluyen.
"""

from datetime import date, datetime, time, timedelta
from typing import Literal

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.api.deps import ROLES_MAPA_PERSONAS
from app.mapa.flujos import EVENTOS, ROLES
from app.models.audit import AuditLog
from app.models.lab import ReagentRequest, SectionTransfer
from app.models.purchase import PurchaseOrder
from app.models.supplier import SupplierIncident
from app.models.user import User
from app.utils.dates import LAB_TZ, ahora_utc

Agrupar = Literal["persona", "rol"]

# Pendientes: tabla del flujo → (evento, rol que debe actuar). Igual que en app/mapa/flujos.py
PENDIENTES = {
    "pedido": ("solicitud", "coordinador", "Pedido por aprobar"),
    "traslado": ("solicitud", "auxiliar", "Traslado por confirmar"),
    "incidente": ("incidente", "coordinador", "Incidente de proveedor abierto"),
    "solicitud_bodega": ("solicitud", "auxiliar", "Solicitud de reactivos por entregar"),
}


def _limites(desde: date, hasta: date) -> tuple[datetime, datetime]:
    """Días completos en hora de Colombia → instantes para comparar con created_at."""
    return (datetime.combine(desde, time.min, LAB_TZ), datetime.combine(hasta + timedelta(days=1), time.min, LAB_TZ))


def _nodo_rol(rol: str) -> dict:
    return {"id": f"rol:{rol}", "etiqueta": ROLES.get(rol, rol), "rol": rol, "tipo": "rol"}


async def actividad(
    db: AsyncSession, viewer: User, desde: date, hasta: date, agrupar: Agrupar = "rol",
    seccion: int | None = None, tipo: str | None = None,
) -> dict:
    if agrupar == "persona" and viewer.role not in ROLES_MAPA_PERSONAS:
        agrupar = "rol"  # coordinación, gerencia y bodega solo lo ven por rol
    ini, fin = _limites(desde, hasta)
    ua, ut = aliased(User), aliased(User)
    destino_rol = func.coalesce(ut.role, AuditLog.target_role)
    filtros = [AuditLog.event_type.is_not(None), AuditLog.created_at >= ini, AuditLog.created_at < fin,
               or_(AuditLog.target_user_id.is_not(None), AuditLog.target_role.is_not(None))]
    if seccion:
        filtros.append(AuditLog.section_id == seccion)
    if tipo:
        filtros.append(AuditLog.event_type == tipo)
    if viewer.role == "auxiliar":
        filtros.append(or_(AuditLog.user_id == viewer.id, AuditLog.target_user_id == viewer.id,
                           AuditLog.target_role == "auxiliar"))

    if agrupar == "rol":
        cols = [ua.role.label("o_rol"), destino_rol.label("d_rol"), AuditLog.event_type]
    else:
        cols = [ua.role.label("o_rol"), destino_rol.label("d_rol"), AuditLog.event_type,
                ua.id.label("o_id"), ua.full_name.label("o_nombre"), ut.id.label("d_id"), ut.full_name.label("d_nombre")]
    q = (select(*cols, func.count().label("n"))
         .join(ua, ua.id == AuditLog.user_id)
         .outerjoin(ut, ut.id == AuditLog.target_user_id)
         .where(*filtros)
         .group_by(*cols))
    filas = (await db.execute(q)).all()

    nodos: dict[str, dict] = {}
    aristas: dict[tuple, dict] = {}

    def nodo_persona(uid, nombre, rol) -> str:
        nid = f"persona:{uid}"
        nodos.setdefault(nid, {"id": nid, "etiqueta": nombre, "rol": rol, "tipo": "persona"})
        return nid

    def nodo_rol(rol) -> str:
        n = _nodo_rol(rol)
        nodos.setdefault(n["id"], n)
        return n["id"]

    def sumar(origen, destino, evento, cantidad=0, pendientes=0):
        if origen == destino:
            return  # acciones sobre uno mismo no son un flujo entre personas
        a = aristas.setdefault((origen, destino, evento), {
            "origen": origen, "destino": destino, "tipo": evento, "etiqueta": EVENTOS.get(evento, evento),
            "cantidad": 0, "pendientes": 0})
        a["cantidad"] += cantidad
        a["pendientes"] += pendientes

    for f in filas:
        if agrupar == "rol":
            sumar(nodo_rol(f.o_rol), nodo_rol(f.d_rol), f.event_type, cantidad=f.n)
        else:
            o = nodo_persona(f.o_id, f.o_nombre, f.o_rol)
            d = nodo_persona(f.d_id, f.d_nombre, f.d_rol) if f.d_id else nodo_rol(f.d_rol)
            sumar(o, d, f.event_type, cantidad=f.n)

    for p in await _pendientes_agrupados(db, viewer, agrupar, seccion, tipo):
        o = nodo_rol(p["o_rol"]) if agrupar == "rol" else nodo_persona(p["o_id"], p["o_nombre"], p["o_rol"])
        sumar(o, nodo_rol(p["d_rol"]), p["evento"], pendientes=p["n"])

    lista = sorted(aristas.values(), key=lambda a: (a["origen"], a["destino"], a["tipo"]))
    return {
        "agrupar": agrupar,
        "desde": desde, "hasta": hasta,
        "nodos": [n for n in nodos.values() if any(n["id"] in (a["origen"], a["destino"]) for a in lista)],
        "aristas": lista,
        "resumen": {
            "eventos": sum(a["cantidad"] for a in lista),
            "pendientes": sum(a["pendientes"] for a in lista),
            "por_tipo": {t: sum(a["cantidad"] for a in lista if a["tipo"] == t) for t in EVENTOS
                         if any(a["tipo"] == t for a in lista)},
        },
        "generado_en": ahora_utc(),
    }


def _consultas_pendientes(seccion: int | None):
    """(clave, select de user_id solicitante, filtro de sección o None si el flujo no tiene sección)."""
    yield "pedido", select(PurchaseOrder.requested_by.label("uid"), func.count().label("n")).where(
        PurchaseOrder.status == "pendiente_aprobacion"), None
    q = select(SectionTransfer.requested_by.label("uid"), func.count().label("n")).where(SectionTransfer.status == "pendiente")
    yield "traslado", q, (SectionTransfer.to_section_id == seccion) if seccion else None
    yield "incidente", select(SupplierIncident.reported_by.label("uid"), func.count().label("n")).where(
        SupplierIncident.resolved_at.is_(None)), None
    q = select(ReagentRequest.requested_by.label("uid"), func.count().label("n")).where(ReagentRequest.status == "pendiente")
    yield "solicitud_bodega", q, (ReagentRequest.section_id == seccion) if seccion else None


async def _pendientes_agrupados(db: AsyncSession, viewer: User, agrupar: Agrupar, seccion, tipo) -> list[dict]:
    out = []
    for clave, q, filtro_seccion in _consultas_pendientes(seccion):
        evento, destino, _ = PENDIENTES[clave]
        if tipo and tipo != evento:
            continue
        if seccion and filtro_seccion is None:
            continue  # el flujo no tiene sección: no entra al filtrar por sección
        if filtro_seccion is not None:
            q = q.where(filtro_seccion)
        sub = q.group_by("uid").subquery()
        filas = (await db.execute(
            select(User.id, User.full_name, User.role, sub.c.n).join(sub, sub.c.uid == User.id))).all()
        for uid, nombre, rol, n in filas:
            if viewer.role == "auxiliar" and uid != viewer.id and destino != "auxiliar":
                continue
            out.append({"o_id": uid, "o_nombre": nombre, "o_rol": rol, "d_rol": destino, "evento": evento, "n": n})
    if agrupar == "rol":
        for p in out:
            p.pop("o_id"), p.pop("o_nombre")
    return out


async def pendientes(db: AsyncSession, viewer: User) -> list[dict]:
    """Solicitudes abiertas por flujo y rol que debe actuar (sin nombres de persona)."""
    res = []
    for clave, q, _ in _consultas_pendientes(None):
        evento, destino, etiqueta = PENDIENTES[clave]
        sub = q.group_by("uid").subquery()
        agregada = select(User.role, func.sum(sub.c.n)).join(sub, sub.c.uid == User.id).group_by(User.role)
        if viewer.role == "auxiliar" and destino != "auxiliar":
            agregada = agregada.where(User.id == viewer.id)  # bodega: solo sus propias solicitudes
        for rol, n in (await db.execute(agregada)).all():
            res.append({"flujo": clave, "etiqueta": etiqueta, "tipo": evento, "origen_rol": rol,
                        "destino_rol": destino, "cantidad": int(n)})
    return res

