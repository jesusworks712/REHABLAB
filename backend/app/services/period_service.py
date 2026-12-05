"""Períodos contables (cierre mensual).

Un mes cerrado queda congelado: no se registran movimientos, exámenes, Kardex, traslados,
recepciones, producción ni justificaciones con fecha de ese mes. Solo admin lo reabre, con motivo.
"""

import uuid
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lab import AccountingPeriod, MonthlyReconciliation, ProductionImport
from app.models.user import User
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError
from app.utils.dates import ahora_utc, hoy_bogota

MESES = ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
         "septiembre", "octubre", "noviembre", "diciembre")


def nombre_periodo(year: int, month: int) -> str:
    return f"{MESES[month - 1]} de {year}"


def validar_mes(year: int, month: int) -> None:
    if not 1 <= month <= 12 or not 2000 <= year <= 2100:
        raise BusinessRuleError("Mes o año inválido")


async def obtener_o_crear(db: AsyncSession, year: int, month: int) -> AccountingPeriod:
    validar_mes(year, month)
    period = (await db.execute(
        select(AccountingPeriod).where(AccountingPeriod.year == year, AccountingPeriod.month == month)
    )).scalar_one_or_none()
    if period is None:
        period = AccountingPeriod(year=year, month=month, status="abierto")
        db.add(period)
        await db.flush()
    return period


async def esta_cerrado(db: AsyncSession, fecha: date) -> bool:
    status = (await db.execute(
        select(AccountingPeriod.status).where(AccountingPeriod.year == fecha.year, AccountingPeriod.month == fecha.month)
    )).scalar_one_or_none()
    return status == "cerrado"


async def verificar_periodo_abierto(db: AsyncSession, fecha: date, accion: str = "registrar datos") -> None:
    """Lanza error si el mes de `fecha` está cerrado."""
    if await esta_cerrado(db, fecha):
        raise BusinessRuleError(
            f"El período de {nombre_periodo(fecha.year, fecha.month)} está cerrado: no se puede {accion}. "
            "Un administrador puede reabrirlo con un motivo."
        )


async def listar(db: AsyncSession) -> list[dict]:
    """Períodos existentes más el mes actual y los 11 anteriores (aunque no tengan registro)."""
    hoy = hoy_bogota()
    meses = set()
    total = hoy.year * 12 + hoy.month - 1
    for i in range(12):
        t = total - i
        meses.add((t // 12, t % 12 + 1))
    periods = {(p.year, p.month): p for p in (await db.execute(select(AccountingPeriod))).scalars()}
    meses |= set(periods)
    imports = dict((await db.execute(
        select(ProductionImport.period_id, func.coalesce(func.sum(ProductionImport.total_records), 0))
        .where(ProductionImport.voided_at.is_(None))
        .group_by(ProductionImport.period_id)
    )).all())
    recon = dict((await db.execute(
        select(MonthlyReconciliation.period_id, func.count()).group_by(MonthlyReconciliation.period_id)
    )).all())
    pendientes = dict((await db.execute(
        select(MonthlyReconciliation.period_id, func.count())
        .where(MonthlyReconciliation.difference != 0, MonthlyReconciliation.justification.is_(None))
        .group_by(MonthlyReconciliation.period_id)
    )).all())
    user_ids = {u for p in periods.values() for u in (p.closed_by, p.reopened_by) if u}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(user_ids)))).all()) if user_ids else {}

    out = []
    for year, month in sorted(meses, reverse=True):
        p = periods.get((year, month))
        out.append({
            "id": p.id if p else None,
            "year": year,
            "month": month,
            "label": nombre_periodo(year, month).capitalize(),
            "status": p.status if p else "abierto",
            "closed_by": nombres.get(p.closed_by) if p else None,
            "closed_at": p.closed_at if p else None,
            "reopened_by": nombres.get(p.reopened_by) if p else None,
            "reopened_at": p.reopened_at if p else None,
            "reopen_reason": p.reopen_reason if p else None,
            "production_records": int(imports.get(p.id, 0)) if p else 0,
            "reconciliation_rows": int(recon.get(p.id, 0)) if p else 0,
            "unjustified_differences": int(pendientes.get(p.id, 0)) if p else 0,
            "is_current": (year, month) == (hoy.year, hoy.month),
        })
    return out


async def periodo_actual(db: AsyncSession) -> dict:
    hoy = hoy_bogota()
    cerrado = await esta_cerrado(db, hoy)
    return {"year": hoy.year, "month": hoy.month, "label": nombre_periodo(hoy.year, hoy.month).capitalize(),
            "status": "cerrado" if cerrado else "abierto"}


async def cerrar(db: AsyncSession, year: int, month: int, user_id: uuid.UUID) -> dict:
    validar_mes(year, month)
    hoy = hoy_bogota()
    if (year, month) >= (hoy.year, hoy.month):
        raise BusinessRuleError("Solo se pueden cerrar meses que ya terminaron")
    period = await obtener_o_crear(db, year, month)
    if period.status == "cerrado":
        raise ConflictError(f"El período de {nombre_periodo(year, month)} ya está cerrado")
    anterior = period.status
    period.status, period.closed_by, period.closed_at = "cerrado", user_id, ahora_utc()
    await db.flush()
    pendientes = (await db.execute(
        select(func.count()).where(
            MonthlyReconciliation.period_id == period.id,
            MonthlyReconciliation.difference != 0,
            MonthlyReconciliation.justification.is_(None),
        )
    )).scalar_one()
    extra = f" Quedaron {pendientes} diferencias de conciliación sin justificar." if pendientes else ""
    await registrar_auditoria(
        db, user_id=user_id, action="close_period", entity_type="accounting_period", entity_id=period.id,
        old_values={"status": anterior}, new_values={"status": "cerrado"},
        description=f"{await nombre_usuario(db, user_id)} cerró el período de {nombre_periodo(year, month)}.{extra}",
    )
    return next(p for p in await listar(db) if (p["year"], p["month"]) == (year, month))


async def reabrir(db: AsyncSession, year: int, month: int, reason: str, user_id: uuid.UUID) -> dict:
    validar_mes(year, month)
    period = await obtener_o_crear(db, year, month)
    if period.status != "cerrado":
        raise ConflictError(f"El período de {nombre_periodo(year, month)} no está cerrado")
    period.status, period.reopened_by, period.reopened_at, period.reopen_reason = (
        "reabierto", user_id, ahora_utc(), reason.strip()
    )
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="reopen_period", entity_type="accounting_period", entity_id=period.id,
        old_values={"status": "cerrado"}, new_values={"status": "reabierto", "motivo": reason},
        description=f"{await nombre_usuario(db, user_id)} reabrió el período de {nombre_periodo(year, month)}. Motivo: {reason.strip()}",
    )
    return next(p for p in await listar(db) if (p["year"], p["month"]) == (year, month))
