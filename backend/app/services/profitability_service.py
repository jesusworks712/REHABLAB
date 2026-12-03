"""Rentabilidad REAL: tarifa cobrada vs costo guardado en cada examen (procedure_logs).

No usa estimaciones: cada examen guardó al registrarse su costo y la tarifa del
contrato vigente en ese momento. Los exámenes sin tarifa (particulares o
procedimientos sin tarifa pactada) se reportan aparte porque no tienen ingreso.
"""

from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.contract import Contract
from app.models.procedure import Procedure, ProcedureLog
from app.schemas.profitability import (
    ContractProfit,
    ContractProfitability,
    GlobalProfitability,
    LossProcedure,
    MonthPoint,
    ProcedureProfit,
    ProfitRow,
)
from app.services.exceptions import BusinessRuleError, NotFoundError
from app.utils.dates import hoy_bogota, inicio_dia_sql, inicio_mes, mes_local_sql

CON_TARIFA = ProcedureLog.agreed_rate.is_not(None)
SIN_TARIFA = ProcedureLog.agreed_rate.is_(None)

# Columnas de totales sobre exámenes con tarifa
_TOTALES = (
    func.count(ProcedureLog.id).label("exams"),
    func.coalesce(func.sum(ProcedureLog.agreed_rate), 0).label("revenue"),
    func.coalesce(func.sum(ProcedureLog.total_cost), 0).label("cost"),
    func.coalesce(func.sum(ProcedureLog.margin), 0).label("margin"),
)


def periodo(fecha_inicio: date | None, fecha_fin: date | None) -> list:
    """Filtros de fecha sobre performed_at, por días completos en hora de Bogotá."""
    if fecha_inicio and fecha_fin and fecha_fin < fecha_inicio:
        raise BusinessRuleError("La fecha final no puede ser anterior a la inicial")
    filters = []
    if fecha_inicio:
        filters.append(ProcedureLog.performed_at >= inicio_dia_sql(fecha_inicio))
    if fecha_fin:
        filters.append(ProcedureLog.performed_at < inicio_dia_sql(fecha_fin + timedelta(days=1)))
    return filters


def _pct(margin: float, revenue: float) -> float | None:
    return margin / revenue * 100 if revenue else None


def fila(exams, revenue, cost, margin) -> dict:
    revenue, cost, margin = float(revenue or 0), float(cost or 0), float(margin or 0)
    return {"exams": int(exams or 0), "revenue": revenue, "cost": cost, "margin": margin, "margin_percentage": _pct(margin, revenue)}


async def rentabilidad_por_contrato(
    db: AsyncSession, contract_id: int, fecha_inicio: date | None = None, fecha_fin: date | None = None
) -> ContractProfitability:
    """Por procedimiento: cantidad, costo total, ingreso (tarifa × cantidad), margen y %."""
    contract = await db.get(Contract, contract_id)
    if contract is None:
        raise NotFoundError("Contrato no encontrado")
    filtros = [ProcedureLog.contract_id == contract_id, *periodo(fecha_inicio, fecha_fin)]

    rows = (
        await db.execute(
            select(Procedure.id, Procedure.cups_code, Procedure.name, *_TOTALES)
            .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
            .where(*filtros, CON_TARIFA)
            .group_by(Procedure.id)
            .order_by(func.sum(ProcedureLog.margin).asc())
        )
    ).all()
    procedures = [
        ProcedureProfit(procedure_id=pid, cups_code=cups, procedure_name=name, **fila(n, rev, cost, m))
        for pid, cups, name, n, rev, cost, m in rows
    ]
    totals = (await db.execute(select(*_TOTALES).where(*filtros, CON_TARIFA))).one()
    sin_tarifa = (await db.execute(select(func.count(ProcedureLog.id)).where(*filtros, SIN_TARIFA))).scalar_one()
    return ContractProfitability(
        contract_id=contract_id,
        entity_name=contract.entity_name,
        fecha_inicio=fecha_inicio,
        fecha_fin=fecha_fin,
        procedures=procedures,
        totals=ProfitRow(**fila(*totals)),
        exams_without_rate=sin_tarifa,
    )


async def rentabilidad_global(
    db: AsyncSession, fecha_inicio: date | None = None, fecha_fin: date | None = None
) -> GlobalProfitability:
    """Resumen por contrato de todos los exámenes con tarifa del periodo."""
    filtros = periodo(fecha_inicio, fecha_fin)
    rows = (
        await db.execute(
            select(Contract.id, Contract.entity_name, *_TOTALES)
            .join(Contract, Contract.id == ProcedureLog.contract_id)
            .where(*filtros, CON_TARIFA)
            .group_by(Contract.id)
            .order_by(func.sum(ProcedureLog.margin).desc())
        )
    ).all()
    contracts = [ContractProfit(contract_id=cid, entity_name=name, **fila(n, rev, c, m)) for cid, name, n, rev, c, m in rows]
    totals = (await db.execute(select(*_TOTALES).where(*filtros, CON_TARIFA))).one()
    n_sin, costo_sin = (
        await db.execute(
            select(func.count(ProcedureLog.id), func.coalesce(func.sum(ProcedureLog.total_cost), 0)).where(*filtros, SIN_TARIFA)
        )
    ).one()
    return GlobalProfitability(
        fecha_inicio=fecha_inicio,
        fecha_fin=fecha_fin,
        contracts=contracts,
        totals=ProfitRow(**fila(*totals)),
        exams_without_rate=n_sin,
        cost_without_rate=float(costo_sin),
    )


async def procedimientos_con_perdida(
    db: AsyncSession, fecha_inicio: date | None = None, fecha_fin: date | None = None, limit: int | None = None
) -> list[LossProcedure]:
    """Procedimiento + contrato donde lo cobrado no alcanzó a cubrir el costo real."""
    margen = func.sum(ProcedureLog.margin)
    query = (
        select(
            Procedure.id,
            Procedure.cups_code,
            Procedure.name,
            Contract.id,
            Contract.entity_name,
            func.count(ProcedureLog.id),
            func.avg(ProcedureLog.total_cost),
            func.avg(ProcedureLog.agreed_rate),
            margen,
            func.sum(ProcedureLog.agreed_rate),
        )
        .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
        .join(Contract, Contract.id == ProcedureLog.contract_id)
        .where(*periodo(fecha_inicio, fecha_fin), CON_TARIFA)
        .group_by(Procedure.id, Contract.id)
        .having(margen < 0)
        .order_by(margen.asc())
    )
    if limit:
        query = query.limit(limit)
    return [
        LossProcedure(
            procedure_id=pid,
            cups_code=cups,
            procedure_name=name,
            contract_id=cid,
            entity_name=entity,
            exams=n,
            avg_cost=float(avg_cost),
            avg_rate=float(avg_rate),
            margin=float(m),
            margin_percentage=float(m) / float(rev) * 100 if rev else 0.0,
        )
        for pid, cups, name, cid, entity, n, avg_cost, avg_rate, m, rev in (await db.execute(query)).all()
    ]


async def serie_mensual(db: AsyncSession, meses: int, filtros: list, solo_con_tarifa: bool) -> list[MonthPoint]:
    """Totales por mes (hora de Bogotá) de los últimos `meses` meses, incluido el actual.
    Los meses sin exámenes aparecen en cero para que la gráfica no salte meses."""
    if not 1 <= meses <= 36:
        raise BusinessRuleError("El número de meses debe estar entre 1 y 36")
    desde = inicio_mes(hoy_bogota(), meses - 1)
    mes = mes_local_sql(ProcedureLog.performed_at).label("mes")
    condiciones = [*filtros, *periodo(desde, None)]
    if solo_con_tarifa:
        condiciones.append(CON_TARIFA)
    rows = (await db.execute(select(mes, *_TOTALES).where(*condiciones).group_by(mes))).all()
    por_mes = {m.strftime("%Y-%m"): fila(n, rev, c, mg) for m, n, rev, c, mg in rows}

    puntos = []
    for i in range(meses - 1, -1, -1):
        key = inicio_mes(hoy_bogota(), i).strftime("%Y-%m")
        puntos.append(MonthPoint(month=key, **por_mes.get(key, fila(0, 0, 0, 0))))
    return puntos


async def tendencia_rentabilidad(db: AsyncSession, contract_id: int | None = None, ultimos_meses: int = 6) -> list[MonthPoint]:
    """Evolución mensual del margen (de un contrato o de todos)."""
    if contract_id is not None and await db.get(Contract, contract_id) is None:
        raise NotFoundError("Contrato no encontrado")
    filtros = [ProcedureLog.contract_id == contract_id] if contract_id is not None else []
    return await serie_mensual(db, ultimos_meses, filtros, solo_con_tarifa=True)
