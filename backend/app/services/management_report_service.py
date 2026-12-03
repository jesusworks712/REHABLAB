"""Reportes gerenciales: producción, rentabilidad por EPS, comparativo mensual,
consumo de insumos e historial de exámenes.

Cada reporte se calcula una vez (`*_datos`) y se muestra en pantalla (JSON) o se
exporta a Excel (`*_excel`) con el mismo contenido. Los datos de exámenes salen de
procedure_logs: costo y tarifa guardados al registrar cada examen.

- Ingreso = suma de las tarifas cobradas (cantidad × tarifa); un examen sin tarifa
  aporta costo pero no ingreso.
- Margen = ingreso − costo; margen % = margen ÷ ingreso.
"""

import uuid
from datetime import date, timedelta

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.contract import Contract
from app.models.inventory import InventoryMovement
from app.models.lot import Lot
from app.models.procedure import Procedure, ProcedureLog
from app.models.product import MeasurementUnit, Product
from app.models.user import User
from app.schemas.management import (
    EpsReport,
    EpsRow,
    MonthlyComparison,
    MonthRow,
    ProductionReport,
    ProductionRow,
    ProductionTotals,
    SupplyConsumptionReport,
    SupplyRow,
)
from app.services import lot_service
from app.services.exceptions import BusinessRuleError, NotFoundError
from app.services.profitability_service import periodo
from app.services.report_service import _fmt, _rango
from app.utils.dates import hoy_bogota, inicio_dia_sql, inicio_mes, mes_local_sql
from app.utils.excel import Col, Report, Sheet

# Semáforo de rentabilidad por EPS (margen %)
MARGEN_VERDE = 20.0
MARGEN_AMARILLO = 10.0
# Comparativo mensual: alerta si el margen cae más de estos puntos de un mes al otro
CAIDA_MARGEN_PUNTOS = 5.0
# Consumo de insumos: resaltar productos con menos de estos días de cobertura
COBERTURA_MINIMA_DIAS = 15
MESES = ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
         "septiembre", "octubre", "noviembre", "diciembre")

_INGRESO = func.coalesce(func.sum(ProcedureLog.agreed_rate), 0)
_COSTO = func.coalesce(func.sum(ProcedureLog.total_cost), 0)
_SIN_TARIFA = func.sum(case((ProcedureLog.agreed_rate.is_(None), 1), else_=0))


def _pct(margen: float, ingreso: float) -> float | None:
    return margen / ingreso * 100 if ingreso else None


def _totales(rows) -> ProductionTotals:
    ingreso = sum(r.total_revenue for r in rows)
    costo = sum(r.total_cost for r in rows)
    return ProductionTotals(
        exams=sum(r.exams for r in rows), total_cost=costo, total_revenue=ingreso,
        total_margin=ingreso - costo, margin_percentage=_pct(ingreso - costo, ingreso),
    )


def _semaforo(pct: float | None) -> str:
    if pct is not None and pct > MARGEN_VERDE:
        return "verde"
    if pct is not None and pct >= MARGEN_AMARILLO:
        return "amarillo"
    return "rojo"


def nombre_mes(mes: str) -> str:
    year, month = mes.split("-")
    return f"{MESES[int(month) - 1].capitalize()} {year}"


async def _nombre(db: AsyncSession, model, id_: int | None, attr: str) -> str | None:
    if not id_:
        return None
    obj = await db.get(model, id_)
    if obj is None:
        raise NotFoundError(f"{model.__name__} no encontrado")
    return getattr(obj, attr)


# --- 3.1 Producción por periodo ---

async def produccion_datos(
    db: AsyncSession, fecha_inicio: date | None, fecha_fin: date | None,
    procedure_id: int | None = None, contract_id: int | None = None,
) -> ProductionReport:
    inicio, fin = _rango(fecha_inicio, fecha_fin)
    filtros = periodo(inicio, fin)
    if procedure_id:
        filtros.append(ProcedureLog.procedure_id == procedure_id)
    if contract_id:
        filtros.append(ProcedureLog.contract_id == contract_id)
    result = await db.execute(
        select(Procedure.id, Procedure.cups_code, Procedure.name, func.count(ProcedureLog.id), _SIN_TARIFA, _COSTO, _INGRESO)
        .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
        .where(*filtros)
        .group_by(Procedure.id)
        .order_by(func.count(ProcedureLog.id).desc(), Procedure.name)
    )
    rows = []
    for pid, cups, name, n, sin_tarifa, costo, ingreso in result.all():
        costo, ingreso = float(costo), float(ingreso)
        rows.append(ProductionRow(
            procedure_id=pid, cups_code=cups, procedure_name=name, exams=n, exams_without_rate=int(sin_tarifa or 0),
            total_cost=costo, total_revenue=ingreso, total_margin=ingreso - costo, margin_percentage=_pct(ingreso - costo, ingreso),
        ))
    return ProductionReport(fecha_inicio=inicio, fecha_fin=fin, rows=rows, totals=_totales(rows))


async def produccion_excel(db: AsyncSession, data: ProductionReport, procedure_id: int | None, contract_id: int | None) -> Report:
    filtros = [f"Periodo: {_fmt(data.fecha_inicio)} a {_fmt(data.fecha_fin)}"]
    if procedure_id:
        filtros.append(f"Procedimiento: {await _nombre(db, Procedure, procedure_id, 'name')}")
    if contract_id:
        filtros.append(f"Contrato: {await _nombre(db, Contract, contract_id, 'entity_name')}")
    return Report(
        title="Producción por periodo",
        filename=f"produccion_{data.fecha_inicio.isoformat()}_a_{data.fecha_fin.isoformat()}.xlsx",
        filters=[" · ".join(filtros)],
        sheets=[Sheet(
            name="Producción",
            columns=[
                Col("Código CUPS", "cups_code", width=13),
                Col("Procedimiento", "procedure_name", width=40),
                Col("Cantidad realizada", "exams", "int", total=True),
                Col("Costo total", "total_cost", "money", width=17, total=True),
                Col("Ingreso total", "total_revenue", "money", width=17, total=True),
                Col("Margen total", "total_margin", "money", width=17, total=True),
                Col("Margen %", "margin_percentage", "pct", ratio=("total_margin", "total_revenue")),
                Col("Sin tarifa", "exams_without_rate", "int", total=True),
            ],
            rows=[r.model_dump() for r in data.rows],
            notes=[
                "Ingreso = suma de las tarifas pactadas cobradas en cada examen. Margen = ingreso − costo real guardado.",
                "Los exámenes sin tarifa (particulares o sin tarifa vigente) suman costo pero no ingreso.",
            ],
        )],
    )


# --- 3.2 Rentabilidad por EPS ---

async def rentabilidad_eps_datos(
    db: AsyncSession, fecha_inicio: date | None, fecha_fin: date | None, contract_id: int | None = None
) -> EpsReport:
    inicio, fin = _rango(fecha_inicio, fecha_fin)
    filtros = periodo(inicio, fin)
    if contract_id:
        filtros.append(ProcedureLog.contract_id == contract_id)
    result = await db.execute(
        select(Contract.id, Contract.entity_name, Contract.contract_number, func.count(ProcedureLog.id), _COSTO, _INGRESO)
        .join(Contract, Contract.id == ProcedureLog.contract_id)
        .where(*filtros)
        .group_by(Contract.id)
    )
    crudo = [(cid, ent, num, n, float(c), float(i)) for cid, ent, num, n, c, i in result.all()]
    ingreso_total = sum(i for *_, i in crudo)
    rows = []
    for cid, entity, numero, n, costo, ingreso in crudo:
        pct = _pct(ingreso - costo, ingreso)
        rows.append(EpsRow(
            contract_id=cid, entity_name=entity, contract_number=numero, exams=n, total_revenue=ingreso,
            total_cost=costo, total_margin=ingreso - costo, margin_percentage=pct,
            revenue_share=ingreso / ingreso_total * 100 if ingreso_total else 0.0, semaforo=_semaforo(pct),
        ))
    rows.sort(key=lambda r: -r.total_revenue)
    return EpsReport(fecha_inicio=inicio, fecha_fin=fin, rows=rows, totals=_totales(rows))


SEMAFORO_TEXTO = {
    "verde": f"Verde (> {MARGEN_VERDE:g} %)",
    "amarillo": f"Amarillo ({MARGEN_AMARILLO:g}–{MARGEN_VERDE:g} %)",
    "rojo": f"Rojo (< {MARGEN_AMARILLO:g} %)",
}


async def rentabilidad_eps_excel(db: AsyncSession, data: EpsReport, contract_id: int | None) -> Report:
    filtros = f"Periodo: {_fmt(data.fecha_inicio)} a {_fmt(data.fecha_fin)}"
    if contract_id:
        filtros += f" · Contrato: {await _nombre(db, Contract, contract_id, 'entity_name')}"
    rows = [{**r.model_dump(), "semaforo_txt": SEMAFORO_TEXTO[r.semaforo]} for r in data.rows]
    return Report(
        title="Rentabilidad por EPS",
        filename=f"rentabilidad_eps_{data.fecha_inicio.isoformat()}_a_{data.fecha_fin.isoformat()}.xlsx",
        filters=[filtros],
        sheets=[Sheet(
            name="Rentabilidad por EPS",
            columns=[
                Col("Contrato / EPS", "entity_name", width=26),
                Col("N° contrato", "contract_number", width=16),
                Col("Procedimientos realizados", "exams", "int", total=True),
                Col("Ingreso total", "total_revenue", "money", width=17, total=True),
                Col("Costo total", "total_cost", "money", width=17, total=True),
                Col("Margen", "total_margin", "money", width=17, total=True),
                Col("Margen %", "margin_percentage", "pct", ratio=("total_margin", "total_revenue")),
                Col("% del ingreso", "revenue_share", "pct", width=11),
                Col("Semáforo", "semaforo_txt", width=20),
            ],
            rows=rows,
            notes=[f"Semáforo: margen mayor a {MARGEN_VERDE:g} % verde, {MARGEN_AMARILLO:g}–{MARGEN_VERDE:g} % amarillo, menor a {MARGEN_AMARILLO:g} % rojo."],
        )],
    )


# --- 3.3 Comparativo mensual ---

def _validar_meses(meses: list[str]) -> list[str]:
    unicos = sorted(set(meses))
    if len(unicos) < 2:
        raise BusinessRuleError("Selecciona al menos 2 meses para comparar")
    if len(unicos) > 24:
        raise BusinessRuleError("Puedes comparar hasta 24 meses")
    for m in unicos:
        try:
            year, month = (int(x) for x in m.split("-"))
            date(year, month, 1)
        except ValueError:
            raise BusinessRuleError(f"Mes inválido: {m}. Usa el formato AAAA-MM") from None
    return unicos


async def comparativo_mensual_datos(db: AsyncSession, meses: list[str]) -> MonthlyComparison:
    meses = _validar_meses(meses)
    primeros = [date(int(m[:4]), int(m[5:]), 1) for m in meses]
    mes_col = mes_local_sql(ProcedureLog.performed_at)
    result = await db.execute(
        select(func.to_char(mes_col, "YYYY-MM"), func.count(ProcedureLog.id), _COSTO, _INGRESO)
        .where(
            ProcedureLog.performed_at >= inicio_dia_sql(primeros[0]),
            ProcedureLog.performed_at < inicio_dia_sql(inicio_mes(primeros[-1] + timedelta(days=32))),
        )
        .group_by(mes_col)
    )
    por_mes = {m: (n, float(c), float(i)) for m, n, c, i in result.all()}
    rows, alerts = [], []
    anterior: MonthRow | None = None
    for m in meses:
        n, costo, ingreso = por_mes.get(m, (0, 0.0, 0.0))
        pct = _pct(ingreso - costo, ingreso)
        cambio = pct - anterior.margin_percentage if pct is not None and anterior and anterior.margin_percentage is not None else None
        caida = cambio is not None and cambio < -CAIDA_MARGEN_PUNTOS
        row = MonthRow(
            month=m, exams=n, total_revenue=ingreso, total_cost=costo, total_margin=ingreso - costo,
            margin_percentage=pct, change_points=cambio, margin_drop_alert=caida,
        )
        if caida:
            alerts.append(
                f"El margen cayó {abs(cambio):.1f} puntos entre {nombre_mes(anterior.month).lower()} "
                f"({anterior.margin_percentage:.1f} %) y {nombre_mes(m).lower()} ({pct:.1f} %)."
            )
        rows.append(row)
        anterior = row
    return MonthlyComparison(rows=rows, alerts=alerts)


def comparativo_mensual_excel(data: MonthlyComparison) -> Report:
    rows = [
        {**r.model_dump(), "mes": nombre_mes(r.month), "alerta": "Caída > 5 puntos" if r.margin_drop_alert else None}
        for r in data.rows
    ]
    return Report(
        title="Comparativo mensual",
        filename=f"comparativo_mensual_{data.rows[0].month}_a_{data.rows[-1].month}.xlsx",
        filters=["Meses: " + ", ".join(nombre_mes(r.month) for r in data.rows)],
        sheets=[Sheet(
            name="Comparativo",
            columns=[
                Col("Mes", "mes", width=16),
                Col("Exámenes realizados", "exams", "int", total=True),
                Col("Ingreso", "total_revenue", "money", width=17, total=True),
                Col("Costo", "total_cost", "money", width=17, total=True),
                Col("Margen", "total_margin", "money", width=17, total=True),
                Col("Margen %", "margin_percentage", "pct", ratio=("total_margin", "total_revenue")),
                Col("Cambio (puntos)", "change_points", "qty", width=12),
                Col("Alerta", "alerta", width=18),
            ],
            rows=rows,
            notes=data.alerts or [f"Ningún mes cae más de {CAIDA_MARGEN_PUNTOS:g} puntos de margen frente al anterior."],
        )],
    )


# --- 3.4 Consumo de insumos ---

async def consumo_insumos_datos(
    db: AsyncSession, fecha_inicio: date | None, fecha_fin: date | None, product_id: int | None = None
) -> SupplyConsumptionReport:
    """Salidas del periodo (exámenes y salidas manuales) y cobertura con el stock ÚTIL actual."""
    inicio, fin = _rango(fecha_inicio, fecha_fin)
    dias = (fin - inicio).days + 1
    filtros = [
        InventoryMovement.movement_type == "salida",
        InventoryMovement.created_at >= inicio_dia_sql(inicio),
        InventoryMovement.created_at < inicio_dia_sql(fin + timedelta(days=1)),
    ]
    if product_id:
        filtros.append(Lot.product_id == product_id)
    consumo = (
        select(
            Lot.product_id,
            func.sum(InventoryMovement.quantity).label("qty"),
            func.sum(InventoryMovement.quantity * func.coalesce(InventoryMovement.unit_cost_at_movement, Lot.unit_cost)).label("cost"),
        )
        .join(Lot, Lot.id == InventoryMovement.lot_id)
        .where(*filtros)
        .group_by(Lot.product_id)
        .subquery()
    )
    existencias = lot_service.existencias_por_producto(hoy_bogota())
    result = await db.execute(
        select(
            Product.id, Product.name, MeasurementUnit.abbreviation, consumo.c.qty, consumo.c.cost,
            func.coalesce(existencias.c.physical, 0), func.coalesce(existencias.c.useful, 0),
        )
        .join(consumo, consumo.c.product_id == Product.id)
        .outerjoin(existencias, existencias.c.product_id == Product.id)
        .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
    )
    rows = []
    for pid, name, unit, qty, cost, fisico, util in result.all():
        qty, util = float(qty or 0), float(util)
        diario = qty / dias
        cobertura = util / diario if diario > 0 else None
        rows.append(SupplyRow(
            product_id=pid, product_name=name, unit=unit, total_consumed=qty, total_cost=float(cost or 0),
            current_stock=float(fisico), useful_stock=util, daily_average=diario, coverage_days=cobertura,
            low_coverage=cobertura is not None and cobertura < COBERTURA_MINIMA_DIAS,
        ))
    # Primero lo urgente: menor cobertura
    rows.sort(key=lambda r: (r.coverage_days is None, r.coverage_days or 0, r.product_name))
    return SupplyConsumptionReport(
        fecha_inicio=inicio, fecha_fin=fin, days=dias, coverage_threshold_days=COBERTURA_MINIMA_DIAS,
        rows=rows, total_cost=sum(r.total_cost for r in rows),
    )


async def consumo_insumos_excel(db: AsyncSession, data: SupplyConsumptionReport, product_id: int | None) -> Report:
    filtros = f"Periodo: {_fmt(data.fecha_inicio)} a {_fmt(data.fecha_fin)} ({data.days} días)"
    if product_id:
        filtros += f" · Producto: {await _nombre(db, Product, product_id, 'name')}"
    rows = [
        {**r.model_dump(), "alerta": f"Menos de {COBERTURA_MINIMA_DIAS} días" if r.low_coverage else None}
        for r in data.rows
    ]
    return Report(
        title="Consumo de insumos",
        filename=f"consumo_insumos_{data.fecha_inicio.isoformat()}_a_{data.fecha_fin.isoformat()}.xlsx",
        filters=[filtros, f"Stock útil: sin lotes vencidos ni que vencen en menos de {lot_service.DIAS_POR_VENCER} días (corte a hoy)"],
        sheets=[Sheet(
            name="Consumo",
            columns=[
                Col("Producto", "product_name", width=36),
                Col("Unidad", "unit", width=9),
                Col("Consumo total", "total_consumed", "qty", width=13),
                Col("Costo total", "total_cost", "money", width=16, total=True),
                Col("Stock actual", "current_stock", "qty", width=12),
                Col("Stock útil", "useful_stock", "qty", width=12),
                Col("Consumo diario promedio", "daily_average", "qty", width=13),
                Col("Cobertura (días)", "coverage_days", "int", width=11),
                Col("Alerta", "alerta", width=20),
            ],
            rows=rows,
            notes=[
                "Consumo = salidas del inventario en el periodo (exámenes registrados y salidas manuales).",
                "Cobertura = stock útil ÷ consumo diario promedio del periodo.",
            ],
        )],
    )


# --- Historial de exámenes (exportación de la página de historial) ---

async def historial_examenes_excel(
    db: AsyncSession, fecha_inicio: date | None, fecha_fin: date | None, procedure_id: int | None,
    contract_id: int | None, performed_by: uuid.UUID | None, con_finanzas: bool,
) -> Report:
    inicio, fin = _rango(fecha_inicio, fecha_fin)
    filtros = periodo(inicio, fin)
    texto = [f"Periodo: {_fmt(inicio)} a {_fmt(fin)}"]
    if procedure_id:
        filtros.append(ProcedureLog.procedure_id == procedure_id)
        texto.append(f"Procedimiento: {await _nombre(db, Procedure, procedure_id, 'name')}")
    if contract_id:
        filtros.append(ProcedureLog.contract_id == contract_id)
        texto.append(f"Contrato: {await _nombre(db, Contract, contract_id, 'entity_name')}")
    if performed_by:
        filtros.append(ProcedureLog.performed_by == performed_by)
        texto.append(f"Registrados por: {await _nombre(db, User, performed_by, 'full_name')}")
    result = await db.execute(
        select(ProcedureLog, Procedure.cups_code, Procedure.name, Contract.entity_name, User.full_name)
        .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
        .outerjoin(Contract, Contract.id == ProcedureLog.contract_id)
        .outerjoin(User, User.id == ProcedureLog.performed_by)
        .where(*filtros)
        .order_by(ProcedureLog.performed_at.desc(), ProcedureLog.id.desc())
    )
    rows = [
        {
            "id": log.id, "at": log.performed_at, "cups": cups, "name": name, "contract": entity or "Particular",
            "qty": 1, "cost": log.total_cost, "rate": log.agreed_rate, "margin": log.margin, "user": user,
        }
        for log, cups, name, entity, user in result.all()
    ]
    columns = [
        Col("N° examen", "id", "int", width=10),
        Col("Fecha y hora", "at", "datetime", width=17),
        Col("Código CUPS", "cups", width=12),
        Col("Procedimiento", "name", width=34),
        Col("EPS / contrato", "contract", width=22),
        Col("Cantidad", "qty", "int", width=9, total=True),
        Col("Costo real", "cost", "money", width=15, total=True),
    ]
    if con_finanzas:
        columns += [
            Col("Tarifa", "rate", "money", width=15, total=True),
            Col("Margen", "margin", "money", width=15, total=True),
        ]
    columns.append(Col("Registrado por", "user", width=24))
    return Report(
        title="Historial de exámenes",
        filename=f"historial_examenes_{inicio.isoformat()}_a_{fin.isoformat()}.xlsx",
        filters=[" · ".join(texto)],
        sheets=[Sheet(name="Exámenes", columns=columns, rows=rows)],
    )
