"""Registro de temperaturas de neveras y congeladores (migración 014).

Jair toma la temperatura de las neveras todos los días a las 7 a. m. y a las 2 p. m. con
termómetro digital (entrevista a bodega, dic. 2026). Es además un registro que pide la
habilitación (Resolución 3100 de 2019). Reglas:
- Una lectura por bodega, día y turno (am = 7:00 a. m., pm = 2:00 p. m.). No se registra futuro.
- Se compara con el rango de la bodega (warehouses.temperature_min/max) y se guarda ese rango con
  la lectura. Fuera de rango exige anotar la acción tomada.
- Una lectura no se borra: admin o coordinación la corrige con motivo (queda en la auditoría).
"""

import calendar
import uuid
from datetime import date
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lab import SectionEnvironmentLog, StorageTemperatureLog
from app.models.product import LabSection, Warehouse
from app.models.user import User
from app.schemas.lab import SectionEnvironmentCorrection, SectionEnvironmentIn, TemperatureCorrection, TemperatureIn
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.services.period_service import nombre_periodo, validar_mes
from app.utils.dates import TZ_NAME, ahora_utc, hoy_bogota

TURNOS = {"am": "7:00 a. m.", "pm": "2:00 p. m."}


def _t(v) -> str:
    return f"{float(v):.1f}".replace(".", ",") + " °C"


def _debida(dia: date, turno: str, hoy: date, hora: int) -> bool:
    """La lectura ya debía estar: días pasados completos; hoy, la de la mañana desde las 7 y la
    de la tarde desde las 2 p. m. (hora de Bogotá)."""
    if dia != hoy:
        return dia < hoy
    return hora >= (7 if turno == "am" else 14)


def _fuera(temp: float, wh: Warehouse) -> bool:
    lo, hi = wh.temperature_min, wh.temperature_max
    return (lo is not None and temp < float(lo)) or (hi is not None and temp > float(hi))


async def neveras(db: AsyncSession) -> list[dict]:
    rows = (await db.scalars(select(Warehouse).where(Warehouse.is_active, Warehouse.temperature_controlled)
                             .order_by(Warehouse.name))).all()
    return [{"id": w.id, "name": w.name, "location": w.location,
             "min": float(w.temperature_min) if w.temperature_min is not None else None,
             "max": float(w.temperature_max) if w.temperature_max is not None else None} for w in rows]


def _fila(r: StorageTemperatureLog, nombres: dict) -> dict:
    return {
        "id": r.id, "warehouse_id": r.warehouse_id, "reading_date": r.reading_date, "shift": r.shift,
        "temperature": float(r.temperature), "min_allowed": float(r.min_allowed) if r.min_allowed is not None else None,
        "max_allowed": float(r.max_allowed) if r.max_allowed is not None else None, "out_of_range": r.out_of_range,
        "action_taken": r.action_taken, "recorded_by": nombres.get(r.recorded_by), "recorded_at": r.recorded_at,
        "corrected_by": nombres.get(r.corrected_by), "corrected_at": r.corrected_at, "correction_reason": r.correction_reason,
    }


async def planilla(db: AsyncSession, year: int, month: int) -> dict:
    """Planilla del mes: por nevera, cada día con su lectura am y pm (o vacía) y el resumen."""
    validar_mes(year, month)
    dias = calendar.monthrange(year, month)[1]
    desde, hasta = date(year, month, 1), date(year, month, dias)
    hoy = hoy_bogota()
    hora = ahora_utc().astimezone(ZoneInfo(TZ_NAME)).hour
    lista = await neveras(db)
    rows = (await db.scalars(select(StorageTemperatureLog).where(
        StorageTemperatureLog.reading_date.between(desde, hasta)))).all()
    uids = {u for r in rows for u in (r.recorded_by, r.corrected_by) if u}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all()) if uids else {}
    por = {(r.warehouse_id, r.reading_date, r.shift): _fila(r, nombres) for r in rows}

    out = []
    for w in lista:
        lecturas = [por[k] for k in por if k[0] == w["id"]]
        debidas = sum(1 for d in range(1, dias + 1) for s in TURNOS if _debida(date(year, month, d), s, hoy, hora))
        out.append({
            **w,
            "days": [{"day": d, "am": por.get((w["id"], date(year, month, d), "am")),
                      "pm": por.get((w["id"], date(year, month, d), "pm"))} for d in range(1, dias + 1)],
            "readings": len(lecturas), "expected": debidas,
            "missing": max(debidas - len([x for x in lecturas if x["reading_date"] <= hoy]), 0),
            "out_of_range": sum(1 for x in lecturas if x["out_of_range"]),
            "min_read": min((x["temperature"] for x in lecturas), default=None),
            "max_read": max((x["temperature"] for x in lecturas), default=None),
        })
    return {"year": year, "month": month, "period": nombre_periodo(year, month), "days": dias,
            "shifts": TURNOS, "warehouses": out}


async def hoy_pendientes(db: AsyncSession) -> dict:
    """Lecturas de hoy que faltan (para el aviso de la bodega)."""
    hoy = hoy_bogota()
    lista = await neveras(db)
    hechas = set((await db.execute(select(StorageTemperatureLog.warehouse_id, StorageTemperatureLog.shift)
                                   .where(StorageTemperatureLog.reading_date == hoy))).all())
    faltan = [{"warehouse_id": w["id"], "warehouse": w["name"], "shift": s, "shift_label": TURNOS[s]}
              for w in lista for s in TURNOS if (w["id"], s) not in hechas]
    return {"date": hoy, "missing": faltan}


async def registrar(db: AsyncSession, data: TemperatureIn, user_id: uuid.UUID) -> dict:
    fecha = data.reading_date or hoy_bogota()
    if fecha > hoy_bogota():
        raise BusinessRuleError("No se registran temperaturas de días futuros")
    wh = await db.get(Warehouse, data.warehouse_id)
    if wh is None or not wh.is_active:
        raise NotFoundError("Nevera no encontrada o inactiva")
    if not wh.temperature_controlled:
        raise BusinessRuleError(f"«{wh.name}» no tiene control de temperatura (márquelo en Configuración)")
    existe = await db.scalar(select(StorageTemperatureLog.id).where(
        StorageTemperatureLog.warehouse_id == wh.id, StorageTemperatureLog.reading_date == fecha,
        StorageTemperatureLog.shift == data.shift))
    if existe:
        raise ConflictError(f"Ya está registrada la lectura de {TURNOS[data.shift]} del {fecha:%d/%m/%Y} en {wh.name}. "
                            "Si está errada, coordinación la puede corregir.")
    fuera = _fuera(data.temperature, wh)
    accion = (data.action_taken or "").strip() or None
    if fuera and not accion:
        rango = f"{_t(wh.temperature_min)} a {_t(wh.temperature_max)}"
        raise BusinessRuleError(f"{_t(data.temperature)} está fuera del rango de {wh.name} ({rango}): anote la acción tomada")
    r = StorageTemperatureLog(
        warehouse_id=wh.id, reading_date=fecha, shift=data.shift, temperature=data.temperature,
        min_allowed=wh.temperature_min, max_allowed=wh.temperature_max, out_of_range=fuera,
        action_taken=accion, recorded_by=user_id,
    )
    db.add(r)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="temperature_log", entity_id=r.id,
        new_values={**data.model_dump(), "reading_date": str(fecha), "fuera_de_rango": fuera},
        description=(f"{await nombre_usuario(db, user_id)} registró {_t(data.temperature)} en {wh.name} "
                     f"({TURNOS[data.shift]} del {fecha:%d/%m/%Y})" + (f": FUERA DE RANGO. Acción: {accion}" if fuera else ".")),
    )
    return _fila(r, {user_id: await nombre_usuario(db, user_id)})


# ===========================================================================
# Secciones del laboratorio — temperatura y humedad ambiente (migración 025)
# ===========================================================================

def _porc(v) -> str:
    return f"{float(v):.1f} %"


async def secciones_ambiente(db: AsyncSession) -> list[dict]:
    """Secciones con control de ambiente activado."""
    rows = (await db.scalars(
        select(LabSection)
        .where(LabSection.is_active, LabSection.tracks_environment)
        .order_by(LabSection.name)
    )).all()
    return [{
        "id": s.id, "name": s.name,
        "temp_min": float(s.env_temp_min) if s.env_temp_min is not None else None,
        "temp_max": float(s.env_temp_max) if s.env_temp_max is not None else None,
        "humidity_min": float(s.env_humidity_min) if s.env_humidity_min is not None else None,
        "humidity_max": float(s.env_humidity_max) if s.env_humidity_max is not None else None,
    } for s in rows]


def _fila_sec(r: SectionEnvironmentLog, nombres: dict) -> dict:
    return {
        "id": r.id, "section_id": r.section_id,
        "reading_date": r.reading_date, "shift": r.shift,
        "temperature": float(r.temperature) if r.temperature is not None else None,
        "humidity": float(r.humidity) if r.humidity is not None else None,
        "temp_out_of_range": r.temp_out_of_range,
        "humidity_out_of_range": r.humidity_out_of_range,
        "out_of_range": r.temp_out_of_range or r.humidity_out_of_range,
        "action_taken": r.action_taken,
        "recorded_by": nombres.get(r.recorded_by),
        "recorded_at": r.recorded_at,
        "corrected_by": nombres.get(r.corrected_by),
        "corrected_at": r.corrected_at,
        "correction_reason": r.correction_reason,
    }


async def planilla_secciones(db: AsyncSession, year: int, month: int) -> dict:
    """Planilla del mes para secciones: días × turnos con temperatura y humedad."""
    validar_mes(year, month)
    dias = calendar.monthrange(year, month)[1]
    desde, hasta = date(year, month, 1), date(year, month, dias)
    hoy = hoy_bogota()
    hora = ahora_utc().astimezone(ZoneInfo(TZ_NAME)).hour
    lista = await secciones_ambiente(db)
    rows = (await db.scalars(select(SectionEnvironmentLog).where(
        SectionEnvironmentLog.reading_date.between(desde, hasta)))).all()
    uids = {u for r in rows for u in (r.recorded_by, r.corrected_by) if u}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all()) if uids else {}
    por = {(r.section_id, r.reading_date, r.shift): _fila_sec(r, nombres) for r in rows}

    out = []
    for s in lista:
        lecturas = [por[k] for k in por if k[0] == s["id"]]
        debidas = sum(1 for d in range(1, dias + 1) for sh in TURNOS if _debida(date(year, month, d), sh, hoy, hora))
        out.append({
            **s,
            "days": [{
                "day": d,
                "am": por.get((s["id"], date(year, month, d), "am")),
                "pm": por.get((s["id"], date(year, month, d), "pm")),
            } for d in range(1, dias + 1)],
            "readings": len(lecturas),
            "expected": debidas,
            "missing": max(debidas - len([x for x in lecturas if x["reading_date"] <= hoy]), 0),
            "out_of_range": sum(1 for x in lecturas if x["out_of_range"]),
            "min_temp": min((x["temperature"] for x in lecturas if x["temperature"] is not None), default=None),
            "max_temp": max((x["temperature"] for x in lecturas if x["temperature"] is not None), default=None),
            "min_humidity": min((x["humidity"] for x in lecturas if x["humidity"] is not None), default=None),
            "max_humidity": max((x["humidity"] for x in lecturas if x["humidity"] is not None), default=None),
        })
    return {"year": year, "month": month, "period": nombre_periodo(year, month), "days": dias,
            "shifts": TURNOS, "sections": out}


async def hoy_pendientes_secciones(db: AsyncSession) -> dict:
    hoy = hoy_bogota()
    lista = await secciones_ambiente(db)
    hechas = set((await db.execute(
        select(SectionEnvironmentLog.section_id, SectionEnvironmentLog.shift)
        .where(SectionEnvironmentLog.reading_date == hoy)
    )).all())
    faltan = [{"section_id": s["id"], "section": s["name"], "shift": sh, "shift_label": TURNOS[sh]}
              for s in lista for sh in TURNOS if (s["id"], sh) not in hechas]
    return {"date": hoy, "missing": faltan}


async def registrar_seccion(db: AsyncSession, data: SectionEnvironmentIn, user_id: uuid.UUID) -> dict:
    fecha = data.reading_date or hoy_bogota()
    if fecha > hoy_bogota():
        raise BusinessRuleError("No se registran lecturas de días futuros")
    sec = await db.get(LabSection, data.section_id)
    if sec is None or not sec.is_active:
        raise NotFoundError("Sección no encontrada o inactiva")
    if not sec.tracks_environment:
        raise BusinessRuleError(f"«{sec.name}» no tiene control de ambiente activado (actívalo en Configuración → Secciones)")
    existe = await db.scalar(select(SectionEnvironmentLog.id).where(
        SectionEnvironmentLog.section_id == sec.id,
        SectionEnvironmentLog.reading_date == fecha,
        SectionEnvironmentLog.shift == data.shift))
    if existe:
        raise ConflictError(f"Ya está registrada la lectura de {TURNOS[data.shift]} del {fecha:%d/%m/%Y} en {sec.name}.")

    temp_fuera = False
    if data.temperature is not None and (sec.env_temp_min is not None or sec.env_temp_max is not None):
        temp_fuera = (sec.env_temp_min is not None and data.temperature < float(sec.env_temp_min)) or \
                     (sec.env_temp_max is not None and data.temperature > float(sec.env_temp_max))
    hum_fuera = False
    if data.humidity is not None and (sec.env_humidity_min is not None or sec.env_humidity_max is not None):
        hum_fuera = (sec.env_humidity_min is not None and data.humidity < float(sec.env_humidity_min)) or \
                    (sec.env_humidity_max is not None and data.humidity > float(sec.env_humidity_max))

    out_of_range = temp_fuera or hum_fuera
    accion = (data.action_taken or "").strip() or None
    if out_of_range and not accion:
        raise BusinessRuleError("El valor está fuera del rango de la sección. Anota la acción tomada.")

    r = SectionEnvironmentLog(
        section_id=sec.id, reading_date=fecha, shift=data.shift,
        temperature=data.temperature, humidity=data.humidity,
        temp_out_of_range=temp_fuera, humidity_out_of_range=hum_fuera,
        action_taken=accion, recorded_by=user_id,
    )
    db.add(r)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="section_environment_log", entity_id=r.id,
        new_values={"section": sec.name, "shift": data.shift, "temperature": data.temperature, "humidity": data.humidity, "fuera": out_of_range},
        description=(f"{await nombre_usuario(db, user_id)} registró ambiente de {sec.name} ({TURNOS[data.shift]} del {fecha:%d/%m/%Y})"
                     + (f": FUERA DE RANGO. Acción: {accion}" if out_of_range else ".")),
    )
    return _fila_sec(r, {user_id: await nombre_usuario(db, user_id)})


async def corregir_seccion(db: AsyncSession, log_id: int, data: SectionEnvironmentCorrection, user_id: uuid.UUID) -> dict:
    r = await db.get(SectionEnvironmentLog, log_id)
    if r is None:
        raise NotFoundError("Lectura no encontrada")
    sec = await db.get(LabSection, r.section_id)
    temp_fuera = False
    if data.temperature is not None and (sec.env_temp_min is not None or sec.env_temp_max is not None):
        temp_fuera = (sec.env_temp_min is not None and data.temperature < float(sec.env_temp_min)) or \
                     (sec.env_temp_max is not None and data.temperature > float(sec.env_temp_max))
    hum_fuera = False
    if data.humidity is not None and (sec.env_humidity_min is not None or sec.env_humidity_max is not None):
        hum_fuera = (sec.env_humidity_min is not None and data.humidity < float(sec.env_humidity_min)) or \
                    (sec.env_humidity_max is not None and data.humidity > float(sec.env_humidity_max))
    out_of_range = temp_fuera or hum_fuera
    accion = (data.action_taken or "").strip() or None
    if out_of_range and not accion:
        raise BusinessRuleError("El valor está fuera de rango: anote la acción tomada")
    r.temperature = data.temperature
    r.humidity = data.humidity
    r.temp_out_of_range = temp_fuera
    r.humidity_out_of_range = hum_fuera
    r.action_taken = accion
    r.corrected_by = user_id
    r.corrected_at = ahora_utc()
    r.correction_reason = data.reason
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="update", entity_type="section_environment_log", entity_id=r.id,
        new_values={"temperature": data.temperature, "humidity": data.humidity, "motivo": data.reason},
        description=(f"{await nombre_usuario(db, user_id)} corrigió el ambiente de {sec.name} ({TURNOS[r.shift]} del {r.reading_date:%d/%m/%Y}). Motivo: {data.reason}"),
    )
    uids = {u for u in (r.recorded_by, r.corrected_by) if u}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all())
    return _fila_sec(r, nombres)


async def corregir(db: AsyncSession, log_id: int, data: TemperatureCorrection, user_id: uuid.UUID) -> dict:
    r = await db.get(StorageTemperatureLog, log_id)
    if r is None:
        raise NotFoundError("Lectura no encontrada")
    wh = await db.get(Warehouse, r.warehouse_id)
    antes = {"temperature": float(r.temperature), "action_taken": r.action_taken}
    fuera = (r.min_allowed is not None and data.temperature < float(r.min_allowed)) or (
        r.max_allowed is not None and data.temperature > float(r.max_allowed))
    accion = (data.action_taken or "").strip() or None
    if fuera and not accion:
        raise BusinessRuleError(f"{_t(data.temperature)} está fuera de rango: anote la acción tomada")
    r.temperature, r.out_of_range, r.action_taken = data.temperature, fuera, accion
    r.corrected_by, r.corrected_at, r.correction_reason = user_id, ahora_utc(), data.reason
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="update", entity_type="temperature_log", entity_id=r.id,
        old_values=antes, new_values={"temperature": data.temperature, "action_taken": accion, "motivo": data.reason},
        description=(f"{await nombre_usuario(db, user_id)} corrigió la temperatura de {wh.name} "
                     f"({TURNOS[r.shift]} del {r.reading_date:%d/%m/%Y}) de {_t(antes['temperature'])} a "
                     f"{_t(data.temperature)}. Motivo: {data.reason}"),
    )
    uids = {u for u in (r.recorded_by, r.corrected_by) if u}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all())
    return _fila(r, nombres)
