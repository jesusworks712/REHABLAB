"""Kardex personal del bacteriólogo.

Es el registro diario que cada bacteriólogo lleva de sus reactivos (antes en Excel):
- ingreso: lo que recibe de la bodega para su sección.
- salida: lo que usa.
- devolucion: lo que devuelve a la bodega.
Saldo = ingresos − salidas − devoluciones.

NO mueve el inventario (las salidas reales son las FEFO del sistema): se compara con el sistema
en `conciliacion_kardex` y la diferencia se muestra para revisión, sin ajustar nada
automáticamente. Un registro errado no se borra: se anula con motivo.
"""

import calendar
import uuid
from collections import defaultdict
from datetime import date

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.inventory import InventoryMovement
from app.models.lab import BacteriologistSection, KardexEntry
from app.models.lot import Lot
from app.models.product import LabSection, MeasurementUnit, Product
from app.models.user import User
from app.schemas.lab import KardexEntryCreate
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, NotFoundError
from app.services.period_service import nombre_periodo, validar_mes, verificar_periodo_abierto
from app.utils.dates import ahora_utc, hoy_bogota, inicio_dia_sql

SUPERVISORES = ("admin", "coordinador")
# Consultan el Kardex de cualquier bacteriólogo sin registrar a su nombre (Dra. Pilar: la bodega)
LECTORES = SUPERVISORES + ("auxiliar",)
# Orden y títulos de los bloques del formato Kardex del laboratorio (AD-LAB-FOK-01)
TIPOS_PRODUCTO = {
    "reactivo": "Reactivos", "reactivo_auxiliar": "Reactivos auxiliares", "control": "Controles",
    "calibrador": "Calibradores", "diluyente": "Diluyentes", "solucion_lavado": "Soluciones de lavado",
    "insumo": "Insumos", None: "Sin clasificar",
}
_ORDEN_TIPO = {k: i for i, k in enumerate(TIPOS_PRODUCTO)}
TIPOS = {"ingreso": "un ingreso", "salida": "una salida", "devolucion": "una devolución"}


def _num(v) -> float:
    return float(v or 0)


def _fmt(v: float) -> str:
    return f"{v:,.2f}".rstrip("0").rstrip(".").replace(",", "_").replace(".", ",").replace("_", ".")


async def secciones_de(db: AsyncSession, user_id: uuid.UUID) -> list[dict]:
    rows = (await db.execute(
        select(LabSection.id, LabSection.name, BacteriologistSection.is_primary)
        .join(BacteriologistSection, BacteriologistSection.section_id == LabSection.id)
        .where(BacteriologistSection.user_id == user_id)
        .order_by(BacteriologistSection.is_primary.desc(), LabSection.name)
    )).all()
    return [{"id": r.id, "name": r.name, "is_primary": r.is_primary} for r in rows]


async def _usuario_objetivo(db: AsyncSession, actor: User, user_id: uuid.UUID | None,
                            lectura: bool = False) -> User:
    """El bacteriólogo solo opera sobre sí mismo; admin/coordinador sobre cualquier bacteriólogo.
    Con `lectura`, la bodega (auxiliar) también consulta el de cualquiera."""
    if user_id is None or user_id == actor.id:
        return actor
    if actor.role not in (LECTORES if lectura else SUPERVISORES):
        raise BusinessRuleError("Solo puedes ver y registrar tu propio Kardex")
    target = await db.get(User, user_id)
    if target is None:
        raise NotFoundError("Usuario no encontrado")
    return target


async def productos_kardex(db: AsyncSession, actor: User, user_id: uuid.UUID | None = None) -> list[dict]:
    """Reactivos que el bacteriólogo puede registrar: los activos de sus secciones asignadas.
    Admin/coordinador sin bacteriólogo elegido ven todos."""
    target = await _usuario_objetivo(db, actor, user_id, lectura=True)
    query = (
        select(Product.id, Product.name, Product.internal_code, Product.section_id, LabSection.name.label("section"),
               MeasurementUnit.abbreviation.label("unit"), Product.units_per_presentation, Product.presentation)
        .outerjoin(LabSection, LabSection.id == Product.section_id)
        .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
        .where(Product.is_active.is_(True))
        .order_by(Product.name)
    )
    if target.role == "bacteriologo":
        secciones = [s["id"] for s in await secciones_de(db, target.id)]
        if not secciones:
            return []
        query = query.where(Product.section_id.in_(secciones))
    rows = (await db.execute(query)).mappings().all()
    return [{**r, "units_per_presentation": float(r["units_per_presentation"]) if r["units_per_presentation"] else None}
            for r in rows]


async def lotes_producto(db: AsyncSession, product_id: int) -> list[dict]:
    rows = (await db.execute(
        select(Lot.id, Lot.lot_number, Lot.expiry_date, Lot.current_quantity)
        .where(Lot.product_id == product_id, Lot.status.in_(("disponible", "cuarentena", "agotado")))
        .order_by(Lot.expiry_date)
    )).all()
    return [{"id": r.id, "lot_number": r.lot_number, "expiry_date": r.expiry_date,
             "current_quantity": _num(r.current_quantity)} for r in rows]


async def registrar(db: AsyncSession, data: KardexEntryCreate, actor: User) -> dict:
    target = await _usuario_objetivo(db, actor, data.user_id)
    if target.role != "bacteriologo" and target.id != actor.id:
        raise BusinessRuleError("Solo se registra Kardex a nombre de un bacteriólogo")
    hoy = hoy_bogota()
    if data.entry_date > hoy:
        raise BusinessRuleError("La fecha del registro no puede ser futura")
    await verificar_periodo_abierto(db, data.entry_date, "registrar en el Kardex")

    product = await db.get(Product, data.product_id)
    if product is None or not product.is_active:
        raise NotFoundError("Producto no encontrado o inactivo")
    if target.role == "bacteriologo":
        secciones = [s["id"] for s in await secciones_de(db, target.id)]
        if product.section_id not in secciones:
            raise BusinessRuleError(f"«{product.name}» no pertenece a una sección asignada a {target.full_name}")
    lot = None
    if data.lot_id is not None:
        lot = await db.get(Lot, data.lot_id)
        if lot is None or lot.product_id != product.id:
            raise BusinessRuleError("El lote no corresponde al producto")

    if data.entry_type in ("salida", "devolucion"):
        saldo = await _saldo(db, target.id, product.id, data.entry_date)
        if data.quantity > saldo + 1e-9:
            raise BusinessRuleError(
                f"El saldo de «{product.name}» en el Kardex al {data.entry_date:%d/%m/%Y} es {_fmt(saldo)}: "
                f"no se puede registrar {TIPOS[data.entry_type]} de {_fmt(data.quantity)}"
            )

    entry = KardexEntry(
        user_id=target.id, product_id=product.id, lot_id=data.lot_id, entry_date=data.entry_date,
        entry_type=data.entry_type, quantity=data.quantity, section_id=product.section_id,
        notes=data.notes, created_by=actor.id,
    )
    db.add(entry)
    await db.flush()
    a_nombre = f" en el Kardex de {target.full_name}" if target.id != actor.id else " en su Kardex"
    await registrar_auditoria(
        db, user_id=actor.id, action="create", entity_type="kardex_entry", entity_id=entry.id,
        new_values=data.model_dump(),
        description=(f"{await nombre_usuario(db, actor.id)} registró {TIPOS[data.entry_type]} de {_fmt(data.quantity)} "
                     f"de «{product.name}»{f' (lote {lot.lot_number})' if lot else ''}{a_nombre} "
                     f"con fecha {data.entry_date:%d/%m/%Y}."),
    )
    return {"id": entry.id}


async def _saldo(db: AsyncSession, user_id: uuid.UUID, product_id: int, hasta: date) -> float:
    rows = (await db.execute(
        select(KardexEntry.entry_type, func.sum(KardexEntry.quantity))
        .where(KardexEntry.user_id == user_id, KardexEntry.product_id == product_id,
               KardexEntry.entry_date <= hasta, KardexEntry.voided_at.is_(None))
        .group_by(KardexEntry.entry_type)
    )).all()
    totales = {t: _num(q) for t, q in rows}
    return totales.get("ingreso", 0) - totales.get("salida", 0) - totales.get("devolucion", 0)


async def saldos_por_persona(db: AsyncSession, product_ids: list[int] | None = None, hasta: date | None = None,
                             user_id: uuid.UUID | None = None) -> dict[tuple[uuid.UUID, int], float]:
    """Saldo del Kardex por (bacteriólogo, producto): ingresos − salidas − devoluciones, sin anulados."""
    firmado = case((KardexEntry.entry_type == "ingreso", KardexEntry.quantity), else_=-KardexEntry.quantity)
    q = (select(KardexEntry.user_id, KardexEntry.product_id, func.sum(firmado))
         .where(KardexEntry.voided_at.is_(None)).group_by(KardexEntry.user_id, KardexEntry.product_id))
    if product_ids is not None:
        q = q.where(KardexEntry.product_id.in_(product_ids))
    if hasta is not None:
        q = q.where(KardexEntry.entry_date <= hasta)
    if user_id is not None:
        q = q.where(KardexEntry.user_id == user_id)
    return {(u, p): _num(s) for u, p, s in (await db.execute(q)).all()}


async def saldos_en_poder(db: AsyncSession, product_ids: list[int], hasta: date | None = None) -> dict[int, float]:
    """Lo que tienen los bacteriólogos de cada producto según su Kardex, incluidas las pruebas cargadas
    en el equipo (Dra. Pilar: el equipo las informa y el bacteriólogo las anota en el Kardex). Se resta
    en el pedido. Un saldo negativo de una persona (error de registro) no descuenta: cuenta como cero."""
    if not product_ids:
        return {}
    total: dict[int, float] = defaultdict(float)
    for (_u, pid), saldo in (await saldos_por_persona(db, product_ids, hasta)).items():
        total[pid] += max(0.0, saldo)
    return dict(total)


async def _verificar_saldos_sin(db: AsyncSession, entry: KardexEntry) -> None:
    """Anular un ingreso resta su cantidad desde ese día: ningún día desde entonces puede quedar
    con saldo negativo (las salidas y devoluciones posteriores se apoyaban en ese ingreso)."""
    rows = (await db.execute(
        select(KardexEntry.entry_date, KardexEntry.entry_type, func.sum(KardexEntry.quantity))
        .where(KardexEntry.user_id == entry.user_id, KardexEntry.product_id == entry.product_id,
               KardexEntry.voided_at.is_(None), KardexEntry.id != entry.id)
        .group_by(KardexEntry.entry_date, KardexEntry.entry_type)
        .order_by(KardexEntry.entry_date)
    )).all()
    por_dia: dict[date, float] = defaultdict(float)
    for dia, tipo, q in rows:
        por_dia[dia] += _num(q) if tipo == "ingreso" else -_num(q)
    saldo = 0.0
    for dia in sorted(por_dia):
        saldo += por_dia[dia]
        if dia >= entry.entry_date and saldo < -1e-9:
            raise BusinessRuleError(
                f"No se puede anular este ingreso porque el día {dia:%d/%m/%Y} quedaría con saldo negativo "
                f"({_fmt(saldo)} unidades). Anula primero las salidas o devoluciones que dependen de él."
            )


async def anular(db: AsyncSession, entry_id: int, reason: str, actor: User) -> dict:
    entry = await db.get(KardexEntry, entry_id)
    if entry is None:
        raise NotFoundError("Registro de Kardex no encontrado")
    if entry.voided_at is not None:
        raise BusinessRuleError("El registro ya está anulado")
    if entry.user_id != actor.id and actor.role not in SUPERVISORES:
        raise BusinessRuleError("Solo puedes anular registros de tu propio Kardex")
    await verificar_periodo_abierto(db, entry.entry_date, "anular registros del Kardex")
    if entry.entry_type == "ingreso":
        await _verificar_saldos_sin(db, entry)
    entry.voided_at, entry.voided_by, entry.void_reason = ahora_utc(), actor.id, reason.strip()
    await db.flush()
    product = await db.get(Product, entry.product_id)
    await registrar_auditoria(
        db, user_id=actor.id, action="void", entity_type="kardex_entry", entity_id=entry.id,
        old_values={"anulado": False}, new_values={"anulado": True, "motivo": reason},
        description=(f"{await nombre_usuario(db, actor.id)} anuló {TIPOS[entry.entry_type]} de {_fmt(_num(entry.quantity))} "
                     f"de «{product.name}» del {entry.entry_date:%d/%m/%Y}. Motivo: {reason.strip()}"),
    )
    return {"id": entry.id}


async def _lotes_en_mano(db: AsyncSession, user_id: uuid.UUID, pids: list[int], hasta: date) -> dict[int, list[dict]]:
    """Lotes que el bacteriólogo tiene en su poder al cierre del mes, ESTIMADOS: los ingresos con
    lote se van gastando en orden FEFO con las salidas y devoluciones registradas (el Kardex no
    dice de qué lote sale cada uso). Los ingresos sin lote se descuentan primero. Es lo que el
    Excel del laboratorio muestra como LOTE / F.V / días por vencer (hasta tres lotes)."""
    if not pids:
        return {}
    rows = (await db.execute(
        select(KardexEntry.product_id, KardexEntry.entry_type, KardexEntry.quantity, KardexEntry.lot_id,
               Lot.lot_number, Lot.expiry_date)
        .outerjoin(Lot, Lot.id == KardexEntry.lot_id)
        .where(KardexEntry.user_id == user_id, KardexEntry.product_id.in_(pids),
               KardexEntry.entry_date <= hasta, KardexEntry.voided_at.is_(None))
    )).all()
    ingresos: dict[int, dict[int, dict]] = defaultdict(dict)
    sin_lote: dict[int, float] = defaultdict(float)
    gastado: dict[int, float] = defaultdict(float)
    for r in rows:
        q = _num(r.quantity)
        if r.entry_type != "ingreso":
            gastado[r.product_id] += q
        elif r.lot_id is None:
            sin_lote[r.product_id] += q
        else:
            lote = ingresos[r.product_id].setdefault(r.lot_id, {"lot_id": r.lot_id, "lot_number": r.lot_number,
                                                               "expiry_date": r.expiry_date, "quantity": 0.0})
            lote["quantity"] += q
    hoy = hoy_bogota()
    out: dict[int, list[dict]] = {}
    for pid, lotes in ingresos.items():
        resto = max(gastado[pid] - sin_lote[pid], 0.0)
        vivos = []
        for lote in sorted(lotes.values(), key=lambda x: x["expiry_date"]):
            usado = min(resto, lote["quantity"])
            resto -= usado
            queda = round(lote["quantity"] - usado, 4)
            if queda > 1e-9:
                vivos.append({**lote, "quantity": queda, "days_to_expiry": (lote["expiry_date"] - hoy).days})
        if vivos:
            out[pid] = vivos
    return out


async def cuadricula_mensual(
    db: AsyncSession, actor: User, year: int, month: int, user_id: uuid.UUID | None = None,
    product_id: int | None = None,
) -> dict:
    """Formato del Excel real: una fila por reactivo, columnas por día (1–31) con ingresos y
    salidas, saldo inicial y saldo final. Incluye la lista de registros del mes."""
    validar_mes(year, month)
    target = await _usuario_objetivo(db, actor, user_id, lectura=True)
    dias = calendar.monthrange(year, month)[1]
    inicio, fin = date(year, month, 1), date(year, month, dias)

    base = [KardexEntry.user_id == target.id]
    if product_id:
        base.append(KardexEntry.product_id == product_id)
    previos = (await db.execute(
        select(KardexEntry.product_id, KardexEntry.entry_type, func.sum(KardexEntry.quantity))
        .where(*base, KardexEntry.entry_date < inicio, KardexEntry.voided_at.is_(None))
        .group_by(KardexEntry.product_id, KardexEntry.entry_type)
    )).all()
    entradas = (await db.execute(
        select(KardexEntry).where(*base, KardexEntry.entry_date.between(inicio, fin))
        .order_by(KardexEntry.entry_date, KardexEntry.id)
    )).scalars().all()

    saldo_ini: dict[int, float] = defaultdict(float)
    for pid, tipo, q in previos:
        saldo_ini[pid] += _num(q) if tipo == "ingreso" else -_num(q)
    pids = set(saldo_ini) | {e.product_id for e in entradas}
    # Como el Excel: el Kardex lista todos los reactivos de las secciones del bacteriólogo, aunque
    # el mes no tengan movimiento
    if target.role == "bacteriologo" and not product_id:
        secciones = [x["id"] for x in await secciones_de(db, target.id)]
        if secciones:
            pids |= set((await db.scalars(select(Product.id).where(
                Product.is_active.is_(True), Product.section_id.in_(secciones)))).all())
    info = {}
    if pids:
        info = {r.id: r for r in (await db.execute(
            select(Product.id, Product.name, Product.internal_code, MeasurementUnit.abbreviation.label("unit"),
                   LabSection.name.label("section"), Product.brand, Product.presentation, Product.invima_registry,
                   Product.risk_class, Product.product_type, Product.units_per_presentation)
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .outerjoin(LabSection, LabSection.id == Product.section_id)
            .where(Product.id.in_(pids))
        )).all()}
    en_mano = await _lotes_en_mano(db, target.id, list(pids), fin)
    lot_nums = {}
    lot_ids = {e.lot_id for e in entradas if e.lot_id}
    if lot_ids:
        lot_nums = dict((await db.execute(select(Lot.id, Lot.lot_number).where(Lot.id.in_(lot_ids)))).all())

    filas: dict[int, dict] = {}
    for pid in pids:
        p = info[pid]
        filas[pid] = {
            "product_id": pid, "product_name": p.name, "internal_code": p.internal_code, "unit": p.unit,
            "section": p.section, "opening_balance": round(saldo_ini.get(pid, 0), 4),
            "brand": p.brand, "presentation": p.presentation, "invima_registry": p.invima_registry,
            "risk_class": p.risk_class, "product_type": p.product_type,
            "product_type_label": TIPOS_PRODUCTO.get(p.product_type, "Sin clasificar"),
            "units_per_presentation": float(p.units_per_presentation) if p.units_per_presentation else None,
            "lots": en_mano.get(pid, []),
            "days": {d: {"ingreso": 0.0, "salida": 0.0, "devolucion": 0.0} for d in range(1, dias + 1)},
            "total_ingreso": 0.0, "total_salida": 0.0, "total_devolucion": 0.0,
        }
    registros = []
    for e in entradas:
        if e.voided_at is None:
            f = filas[e.product_id]
            f["days"][e.entry_date.day][e.entry_type] += _num(e.quantity)
            f[f"total_{e.entry_type}"] += _num(e.quantity)
        registros.append({
            "id": e.id, "entry_date": e.entry_date, "entry_type": e.entry_type, "quantity": _num(e.quantity),
            "product_id": e.product_id, "product_name": info[e.product_id].name, "lot_number": lot_nums.get(e.lot_id),
            "notes": e.notes, "voided": e.voided_at is not None, "void_reason": e.void_reason,
            "created_at": e.created_at,
        })
    for f in filas.values():
        f["closing_balance"] = round(f["opening_balance"] + f["total_ingreso"] - f["total_salida"] - f["total_devolucion"], 4)
        f["days"] = [{"day": d, **v} for d, v in f["days"].items()]

    return {
        "user": {"id": target.id, "full_name": target.full_name, "role": target.role},
        "sections": await secciones_de(db, target.id),
        "year": year, "month": month, "label": nombre_periodo(year, month).capitalize(), "days_in_month": dias,
        "rows": sorted(filas.values(), key=lambda r: (_ORDEN_TIPO.get(r["product_type"], 99), r["product_name"])),
        "entries": registros,
    }


async def bacteriologos(db: AsyncSession) -> list[dict]:
    users = (await db.execute(
        select(User).where(User.role == "bacteriologo").order_by(User.full_name)
    )).scalars().all()
    out = []
    for u in users:
        out.append({"id": u.id, "full_name": u.full_name, "email": u.email, "is_active": u.is_active,
                    "sections": await secciones_de(db, u.id)})
    return out


async def resumen_mensual(db: AsyncSession, actor: User, user_id: uuid.UUID, year: int, month: int) -> dict:
    """Totales del mes por reactivo de un bacteriólogo (para la coordinadora)."""
    grid = await cuadricula_mensual(db, actor, year, month, user_id)
    return {
        "user": grid["user"], "sections": grid["sections"], "label": grid["label"], "year": year, "month": month,
        "rows": [{k: r[k] for k in ("product_id", "product_name", "unit", "section", "opening_balance",
                                     "total_ingreso", "total_salida", "total_devolucion", "closing_balance")}
                 for r in grid["rows"]],
        "entries_count": len([e for e in grid["entries"] if not e["voided"]]),
        "voided_count": len([e for e in grid["entries"] if e["voided"]]),
    }


async def conciliacion_kardex(db: AsyncSession, year: int, month: int) -> dict:
    """Kardex de todos los bacteriólogos vs el sistema, por reactivo.

    - Ingresos del Kardex (lo que los bacteriólogos dicen haber recibido) vs salidas del
      inventario del sistema (lo que salió de bodega: salidas FEFO, manuales y por exámenes).
    - Salidas del Kardex (lo usado) se muestran como referencia.
    La diferencia se muestra para revisión; no se ajusta nada.
    """
    validar_mes(year, month)
    dias = calendar.monthrange(year, month)[1]
    inicio, fin = date(year, month, 1), date(year, month, dias)
    kardex = (await db.execute(
        select(KardexEntry.product_id, KardexEntry.user_id, KardexEntry.entry_type, func.sum(KardexEntry.quantity))
        .where(KardexEntry.entry_date.between(inicio, fin), KardexEntry.voided_at.is_(None))
        .group_by(KardexEntry.product_id, KardexEntry.user_id, KardexEntry.entry_type)
    )).all()
    sistema = dict((await db.execute(
        select(Lot.product_id, func.sum(InventoryMovement.quantity))
        .join(Lot, Lot.id == InventoryMovement.lot_id)
        .where(InventoryMovement.movement_type == "salida",
               InventoryMovement.created_at >= inicio_dia_sql(inicio),
               InventoryMovement.created_at < inicio_dia_sql(date(year + (month == 12), month % 12 + 1, 1)))
        .group_by(Lot.product_id)
    )).all())

    por_producto: dict[int, dict] = {}
    nombres_u = dict((await db.execute(select(User.id, User.full_name).where(User.role == "bacteriologo"))).all())
    for pid, uid, tipo, q in kardex:
        row = por_producto.setdefault(pid, {"ingreso": 0.0, "salida": 0.0, "devolucion": 0.0, "by_user": defaultdict(lambda: {"ingreso": 0.0, "salida": 0.0, "devolucion": 0.0})})
        row[tipo] += _num(q)
        row["by_user"][uid][tipo] += _num(q)
    pids = set(por_producto) | set(sistema)
    info = {}
    if pids:
        info = {r.id: r for r in (await db.execute(
            select(Product.id, Product.name, MeasurementUnit.abbreviation.label("unit"), LabSection.name.label("section"))
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .outerjoin(LabSection, LabSection.id == Product.section_id)
            .where(Product.id.in_(pids))
        )).all()}
    filas = []
    for pid in pids:
        k = por_producto.get(pid, {"ingreso": 0.0, "salida": 0.0, "devolucion": 0.0, "by_user": {}})
        recibido = k["ingreso"] - k["devolucion"]
        sis = _num(sistema.get(pid))
        filas.append({
            "product_id": pid, "product_name": info[pid].name, "unit": info[pid].unit, "section": info[pid].section,
            "kardex_ingreso": round(k["ingreso"], 4), "kardex_devolucion": round(k["devolucion"], 4),
            "kardex_salida": round(k["salida"], 4), "system_salidas": round(sis, 4),
            "difference": round(recibido - sis, 4),
            "status": "sin_kardex" if pid not in por_producto else ("coincide" if abs(recibido - sis) < 1e-6 else "diferencia"),
            "by_user": [
                {"user_id": uid, "full_name": nombres_u.get(uid, "—"), **{t: round(v, 4) for t, v in vals.items()}}
                for uid, vals in k["by_user"].items()
            ],
        })
    filas.sort(key=lambda r: (r["status"] != "diferencia", r["product_name"]))
    return {
        "year": year, "month": month, "label": nombre_periodo(year, month).capitalize(),
        "rows": filas,
        "summary": {
            "products": len(filas),
            "with_difference": sum(1 for r in filas if r["status"] == "diferencia"),
            "without_kardex": sum(1 for r in filas if r["status"] == "sin_kardex"),
        },
        "note": "Recibido según Kardex (ingresos − devoluciones) frente a salidas de bodega registradas en el sistema. "
                "Las diferencias se revisan; el sistema no ajusta inventario automáticamente.",
    }


async def exportar_excel(db: AsyncSession, actor: User, year: int, month: int,
                         user_id: uuid.UUID | None = None) -> tuple[bytes, str]:
    """Kardex del mes en Excel con la forma del formato del laboratorio (AD-LAB-FOK-01)."""
    from app.services.report_service import nombre_laboratorio
    from app.utils.kardex_excel import construir

    grid = await cuadricula_mensual(db, actor, year, month, user_id)
    content = construir(grid, await nombre_laboratorio(db))
    quien = grid["user"]["full_name"]
    archivo = f"kardex_{normalizar_archivo(quien)}_{year}-{month:02d}.xlsx"
    await registrar_auditoria(
        db, user_id=actor.id, action="export", entity_type="kardex", entity_id=None,
        new_values={"bacteriologo": quien, "mes": f"{year}-{month:02d}", "archivo": archivo},
        description=f"{actor.full_name} descargó el Kardex de {quien} de {grid['label']} (Excel).",
    )
    return content, archivo


def normalizar_archivo(texto: str) -> str:
    import re
    import unicodedata
    t = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "_", t).strip("_")[:40] or "kardex"


async def exportar_excel_condensado(db: AsyncSession, actor: User, year: int, month: int) -> tuple[bytes, str]:
    """Kardex Condensado por sección: una hoja por sección con la suma de registros de todos
    los bacteriólogos. Solo para admin, coordinador y gerencia."""
    import calendar
    from app.models.lot import Lot
    from app.models.supplier import Supplier
    from app.services.report_service import nombre_laboratorio
    from app.utils.kardex_condensado_excel import construir

    validar_mes(year, month)
    dias = calendar.monthrange(year, month)[1]
    inicio, fin = date(year, month, 1), date(year, month, dias)
    mes_label = nombre_periodo(year, month).capitalize()
    lab_name = await nombre_laboratorio(db)

    # --- Saldos anteriores al mes por producto (todos los bacteriólogos) ---
    firmado_prev = case((KardexEntry.entry_type == "ingreso", KardexEntry.quantity), else_=-KardexEntry.quantity)
    q_prev = (await db.execute(
        select(KardexEntry.product_id, func.sum(firmado_prev))
        .where(KardexEntry.entry_date < inicio, KardexEntry.voided_at.is_(None))
        .group_by(KardexEntry.product_id)
    )).all()
    saldo_ant: dict[int, float] = {pid: _num(s) for pid, s in q_prev}

    # --- Movimientos del mes por producto y día ---
    q_mes = (await db.execute(
        select(KardexEntry.product_id, KardexEntry.entry_date, KardexEntry.entry_type,
               func.sum(KardexEntry.quantity))
        .where(KardexEntry.entry_date.between(inicio, fin), KardexEntry.voided_at.is_(None))
        .group_by(KardexEntry.product_id, KardexEntry.entry_date, KardexEntry.entry_type)
    )).all()
    movimientos: dict[int, dict[int, dict]] = defaultdict(lambda: {d: {"ingreso": 0.0, "salida": 0.0} for d in range(1, 32)})
    for pid, dia, tipo, qty in q_mes:
        if tipo in ("ingreso", "salida", "devolucion"):
            key = "salida" if tipo == "devolucion" else tipo
            movimientos[pid][dia.day][key] += _num(qty)
    total_ing: dict[int, float] = defaultdict(float)
    total_sal: dict[int, float] = defaultdict(float)
    for pid, dias_d in movimientos.items():
        for vals in dias_d.values():
            total_ing[pid] += vals["ingreso"]
            total_sal[pid] += vals["salida"]

    # --- Productos activos con sección ---
    q_prods = (await db.execute(
        select(Product.id, Product.name, Product.brand, Product.presentation,
               Product.invima_registry, Product.risk_class, Product.product_type,
               Product.section_id, LabSection.name.label("section"))
        .outerjoin(LabSection, LabSection.id == Product.section_id)
        .where(Product.is_active.is_(True))
        .order_by(LabSection.name, Product.name)
    )).all()

    # --- Lote vigente más próximo a vencer por producto ---
    hoy = hoy_bogota()
    q_lotes = (await db.execute(
        select(Lot.product_id, Lot.lot_number, Lot.expiry_date, Lot.supplier_id)
        .where(Lot.product_id.in_([p.id for p in q_prods]),
               Lot.status.in_(("disponible", "cuarentena")),
               Lot.current_quantity > 0)
        .order_by(Lot.product_id, Lot.expiry_date)
    )).all()
    lote_por_prod: dict[int, dict] = {}
    for lot in q_lotes:
        if lot.product_id not in lote_por_prod:
            lote_por_prod[lot.product_id] = {
                "lot_number": lot.lot_number,
                "expiry_date": lot.expiry_date,
                "days_to_expiry": (lot.expiry_date - hoy).days,
                "supplier_id": lot.supplier_id,
            }

    # Proveedores
    sup_ids = {v["supplier_id"] for v in lote_por_prod.values() if v.get("supplier_id")}
    proveedores: dict[int, str] = {}
    if sup_ids:
        proveedores = dict((await db.execute(
            select(Supplier.id, Supplier.business_name).where(Supplier.id.in_(sup_ids))
        )).all())

    # --- Agrupar por sección ---
    por_seccion: dict[str, list[dict]] = defaultdict(list)
    for p in q_prods:
        sec_name = p.section or "Sin sección"
        lot_info = lote_por_prod.get(p.id, {})
        sup_id = lot_info.get("supplier_id")
        s_ant = saldo_ant.get(p.id, 0.0)
        t_ing = total_ing.get(p.id, 0.0)
        t_sal = total_sal.get(p.id, 0.0)
        por_seccion[sec_name].append({
            "product_id": p.id,
            "product_name": p.name,
            "brand": p.brand,
            "presentation": p.presentation,
            "invima_registry": p.invima_registry,
            "risk_class": p.risk_class,
            "product_type_label": TIPOS_PRODUCTO.get(p.product_type, "Sin clasificar"),
            "lot_number": lot_info.get("lot_number"),
            "expiry_date": lot_info.get("expiry_date"),
            "days_to_expiry": lot_info.get("days_to_expiry"),
            "supplier_name": proveedores.get(sup_id) if sup_id else None,
            "opening_balance": round(s_ant, 4),
            "total_ingreso": round(t_ing, 4),
            "total_salida": round(t_sal, 4),
            "closing_balance": round(s_ant + t_ing - t_sal, 4),
            "dias": movimientos.get(p.id, {d: {"ingreso": 0.0, "salida": 0.0} for d in range(1, 32)}),
        })

    secciones = [{"name": k, "productos": v} for k, v in sorted(por_seccion.items())]
    content = construir(secciones, year, month, dias, lab_name, mes_label)
    archivo = f"kardex_condensado_{year}-{month:02d}.xlsx"
    await registrar_auditoria(
        db, user_id=actor.id, action="export", entity_type="kardex", entity_id=None,
        new_values={"tipo": "condensado", "mes": f"{year}-{month:02d}", "archivo": archivo},
        description=f"{actor.full_name} descargó el Kardex Condensado de {mes_label} (Excel).",
    )
    return content, archivo
