"""Dashboard gerencial: KPIs, gráficas y tablas para la coordinación del laboratorio.

Inventario desde mv_current_stock (vista materializada) y vw_expiring_lots;
rentabilidad y exámenes desde procedure_logs (datos reales).
"""

import calendar
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.alert import Alert
from app.models.lab import ReagentRequest, SectionTransfer
from app.models.lot import Lot
from app.models.product import MeasurementUnit, Product, Warehouse
from app.models.procedure import Procedure, ProcedureLog, ProcedureRecipe
from app.models.purchase import PurchaseOrder
from app.schemas.profitability import (
    Comparison,
    CostDistribution,
    DashboardOverview,
    ExpiringLot,
    ManagementKPIs,
    MonthPoint,
    PendingActions,
    SectionValue,
    TopProcedure,
)
from app.services import costing_service, lot_service, profitability_service
from app.services.exceptions import NotFoundError
from app.services.profitability_service import CON_TARIFA, periodo
from app.services.views import mv_current_stock, vw_expiring_lots
from app.utils.dates import hoy_bogota, inicio_mes

DIAS_PERDIDAS = 90  # ventana para "procedimientos con pérdida" en el dashboard


def _periodo_mes_anterior(hoy: date) -> tuple[date, date]:
    """Del 1 al mismo día del mes anterior (comparación justa a mitad de mes)."""
    inicio = inicio_mes(hoy, 1)
    ultimo_dia = calendar.monthrange(inicio.year, inicio.month)[1]
    return inicio, inicio.replace(day=min(hoy.day, ultimo_dia))


async def _mes(db: AsyncSession, desde: date, hasta: date) -> tuple[float, float, int]:
    """(margen, ingreso) de exámenes con tarifa y # total de exámenes del periodo."""
    filtros = periodo(desde, hasta)
    margen, ingreso = (
        await db.execute(
            select(func.coalesce(func.sum(ProcedureLog.margin), 0), func.coalesce(func.sum(ProcedureLog.agreed_rate), 0))
            .where(*filtros, CON_TARIFA)
        )
    ).one()
    examenes = (await db.execute(select(func.count(ProcedureLog.id)).where(*filtros))).scalar_one()
    return float(margen), float(ingreso), examenes


async def _contar_examenes(db: AsyncSession, desde: date) -> int:
    return (await db.execute(select(func.count(ProcedureLog.id)).where(*periodo(desde, None)))).scalar_one()


async def kpis_gerenciales(db: AsyncSession) -> ManagementKPIs:
    hoy = hoy_bogota()
    valor = (
        await db.execute(
            select(func.coalesce(func.sum(mv_current_stock.c.total_stock * mv_current_stock.c.weighted_avg_cost), 0))
        )
    ).scalar_one()
    # Bajo mínimo según stock ÚTIL (sin lotes vencidos ni que vencen en < 30 días)
    existencias = lot_service.existencias_por_producto(hoy)
    bajo_minimo = (
        await db.execute(
            select(func.count(Product.id))
            .outerjoin(existencias, existencias.c.product_id == Product.id)
            .where(
                Product.is_active.is_(True),
                Product.stock_minimum > 0,
                func.coalesce(existencias.c.useful, 0) < Product.stock_minimum,
            )
        )
    ).scalar_one()
    por_vencer, en_riesgo = (
        await db.execute(
            select(func.count(), func.coalesce(func.sum(vw_expiring_lots.c.value_at_risk), 0)).where(
                vw_expiring_lots.c.days_until_expiry <= 30
            )
        )
    ).one()
    activas, criticas = (
        await db.execute(
            select(func.count(Alert.id), func.count(Alert.id).filter(Alert.severity == "critical")).where(Alert.status == "activa")
        )
    ).one()

    margen, ingreso, examenes = await _mes(db, inicio_mes(hoy), hoy)
    prev_ini, prev_fin = _periodo_mes_anterior(hoy)
    margen_ant, ingreso_ant, examenes_ant = await _mes(db, prev_ini, prev_fin)
    # Sin exámenes el mes anterior no hay con qué comparar
    hay_anterior = examenes_ant > 0

    return ManagementKPIs(
        inventory_value=float(valor),
        low_stock_products=bajo_minimo,
        expiring_lots_30d=por_vencer,
        value_at_risk_30d=float(en_riesgo),
        active_alerts=activas,
        critical_alerts=criticas,
        month_margin=Comparison(current=margen, previous=margen_ant if hay_anterior else None),
        month_revenue=Comparison(current=ingreso, previous=ingreso_ant if hay_anterior else None),
        month_exams=Comparison(current=examenes, previous=examenes_ant if hay_anterior else None),
        exams_today=await _contar_examenes(db, hoy),
        exams_week=await _contar_examenes(db, hoy - timedelta(days=hoy.weekday())),  # desde el lunes
    )


async def _top(db: AsyncSession, filtros: list, order_by, limit: int, solo_con_tarifa: bool) -> list[TopProcedure]:
    margen = func.sum(ProcedureLog.margin)
    ingreso = func.sum(ProcedureLog.agreed_rate)
    query = (
        select(Procedure.id, Procedure.cups_code, Procedure.name, func.count(ProcedureLog.id), func.sum(ProcedureLog.total_cost), margen, ingreso)
        .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
        .where(*filtros, *([CON_TARIFA] if solo_con_tarifa else []))
        .group_by(Procedure.id)
        .order_by(order_by(margen, ingreso))
        .limit(limit)
    )
    return [
        TopProcedure(
            procedure_id=pid,
            cups_code=cups,
            procedure_name=name,
            exams=n,
            cost=float(cost or 0),
            margin=float(m) if m is not None else None,
            margin_percentage=float(m) / float(rev) * 100 if m is not None and rev else None,
        )
        for pid, cups, name, n, cost, m, rev in (await db.execute(query)).all()
    ]


async def top_procedimientos_mes(db: AsyncSession, limit: int = 10) -> list[TopProcedure]:
    """Los procedimientos más realizados en el mes en curso."""
    hoy = hoy_bogota()
    return await _top(db, periodo(inicio_mes(hoy), hoy), lambda m, r: func.count(ProcedureLog.id).desc(), limit, False)


async def top_procedimientos_perdida(db: AsyncSession, limit: int = 10, dias: int = DIAS_PERDIDAS) -> list[TopProcedure]:
    """Los de peor margen % (exámenes con tarifa de los últimos `dias` días)."""
    hoy = hoy_bogota()
    return await _top(db, periodo(hoy - timedelta(days=dias), hoy), lambda m, r: (m / r).asc(), limit, True)


async def distribucion_costos(db: AsyncSession, procedure_id: int) -> CostDistribution:
    """% insumos / mano de obra / indirectos: promedio real de los exámenes registrados,
    o la estimación actual (Fase 2) si aún no se ha registrado ninguno."""
    if await db.get(Procedure, procedure_id) is None:
        raise NotFoundError("Procedimiento no encontrado")
    n, d, l, o = (
        await db.execute(
            select(
                func.count(ProcedureLog.id),
                func.avg(ProcedureLog.direct_material_cost),
                func.avg(ProcedureLog.labor_cost),
                func.avg(ProcedureLog.overhead_cost),
            ).where(ProcedureLog.procedure_id == procedure_id)
        )
    ).one()
    if n:
        source, direct, labor, overhead = "real", float(d or 0), float(l or 0), float(o or 0)
    else:
        b = await costing_service.calcular_costo_total_procedimiento(db, procedure_id)
        source, direct, labor, overhead = "estimado", b.direct_cost, b.labor_cost, b.overhead_cost
    total = direct + labor + overhead
    pct = (lambda v: v / total * 100 if total else 0.0)
    return CostDistribution(
        procedure_id=procedure_id, source=source, exams=n, direct=direct, labor=labor, overhead=overhead,
        direct_pct=pct(direct), labor_pct=pct(labor), overhead_pct=pct(overhead),
    )


async def valor_inventario_por_seccion(db: AsyncSession) -> list[SectionValue]:
    valor = func.sum(mv_current_stock.c.total_stock * mv_current_stock.c.weighted_avg_cost)
    rows = (
        await db.execute(
            select(func.coalesce(mv_current_stock.c.section_name, "Sin sección"), valor, func.count())
            .where(mv_current_stock.c.total_stock > 0)
            .group_by(mv_current_stock.c.section_name)
            .order_by(valor.desc())
        )
    ).all()
    return [SectionValue(section=s, value=float(v), products=n) for s, v, n in rows]


async def tendencia_examenes(db: AsyncSession, ultimos_meses: int = 6) -> list[MonthPoint]:
    """Cantidad de exámenes por mes (todos, con o sin contrato)."""
    return await profitability_service.serie_mensual(db, ultimos_meses, [], solo_con_tarifa=False)


async def proximos_vencimientos(db: AsyncSession, limit: int = 100) -> list[ExpiringLot]:
    """Lotes con existencias vencidos o que vencen en ≤ 90 días, el más urgente primero.

    Incluye los ya vencidos sin descartar (pérdida), que la vista vw_expiring_lots no trae.
    """
    hoy = hoy_bogota()
    rows = (
        await db.execute(
            select(
                Lot.product_id, Product.name.label("product_name"), Lot.id.label("lot_id"), Lot.lot_number,
                Lot.expiry_date, Lot.current_quantity, Lot.unit_cost,
                Warehouse.name.label("warehouse_name"), MeasurementUnit.abbreviation.label("unit"),
            )
            .join(Product, Product.id == Lot.product_id)
            .outerjoin(Warehouse, Warehouse.id == Lot.warehouse_id)
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .where(*lot_service.con_existencias(), Lot.expiry_date <= hoy + timedelta(days=lot_service.DIAS_EN_RIESGO))
            .order_by(Lot.expiry_date.asc(), Lot.id.asc())
            .limit(limit)
        )
    ).mappings().all()
    return [
        ExpiringLot(
            **{k: r[k] for k in ("product_id", "product_name", "lot_id", "lot_number", "expiry_date", "warehouse_name", "unit")},
            days_until_expiry=(r["expiry_date"] - hoy).days,
            current_quantity=float(r["current_quantity"]),
            unit_cost=float(r["unit_cost"]),
            value_at_risk=float(r["current_quantity"]) * float(r["unit_cost"]),
        )
        for r in rows
    ]


async def pendientes(db: AsyncSession) -> PendingActions:
    po = (await db.execute(
        select(func.count(PurchaseOrder.id)).where(PurchaseOrder.status == "pendiente_aprobacion")
    )).scalar_one()
    tr = (await db.execute(
        select(func.count(SectionTransfer.id)).where(SectionTransfer.status == "pendiente")
    )).scalar_one()
    rq = (await db.execute(
        select(func.count(ReagentRequest.id)).where(ReagentRequest.status == "pendiente")
    )).scalar_one()
    has_recipe = select(ProcedureRecipe.procedure_id).where(ProcedureRecipe.is_required.is_(True)).distinct().correlate(None).scalar_subquery()
    mr = (await db.execute(
        select(func.count(Procedure.id)).where(Procedure.is_active.is_(True), Procedure.id.not_in(has_recipe))
    )).scalar_one()
    return PendingActions(purchase_orders=po, transfers=tr, requests=rq, missing_recipes=mr)


async def resumen(db: AsyncSession) -> DashboardOverview:
    """Todo el dashboard en una sola petición."""
    hoy = hoy_bogota()
    lotes = await proximos_vencimientos(db)
    return DashboardOverview(
        kpis=await kpis_gerenciales(db),
        profit_by_contract=(await profitability_service.rentabilidad_global(db, inicio_mes(hoy), hoy)).contracts,
        exam_trend=await tendencia_examenes(db, 6),
        loss_procedures=await profitability_service.procedimientos_con_perdida(
            db, hoy - timedelta(days=DIAS_PERDIDAS), hoy, limit=8
        ),
        expiring_lots=lotes,
        expiring_value_90d=sum(l.value_at_risk for l in lotes if l.days_until_expiry >= 0),
        expired_value=sum(l.value_at_risk for l in lotes if l.days_until_expiry < 0),
        pending=await pendientes(db),
    )
