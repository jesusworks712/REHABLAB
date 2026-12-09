"""Conciliación mensual: consumo esperado (producción × receta) vs salidas reales del inventario.

Diferencia = real − esperado (positiva: salió más de lo que la producción explica). No se
corrige nada automáticamente: cada diferencia se justifica (desperdicio, calibración, control
de calidad, repetición, error de registro u otro) y queda en el acta de hallazgos.
Al regenerar se conservan las justificaciones ya escritas.
"""

import calendar
import uuid
from collections import defaultdict
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.inventory import InventoryMovement
from app.models.lab import AccountingPeriod, MonthlyReconciliation
from app.models.lot import Lot
from app.models.procedure import Procedure, ProcedureRecipe
from app.models.product import LabSection, MeasurementUnit, Product
from app.models.user import User
from app.schemas.lab import JustifyIn
from app.services import period_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, NotFoundError
from app.services.production_service import parametros_pedido, periodo_txt, produccion_mensual
from app.utils.dates import ahora_utc, inicio_dia_sql

CATEGORIAS = {
    "desperdicio": "Desperdicio", "calibracion": "Calibración", "control_calidad": "Control de calidad",
    "repeticion": "Repetición de pruebas", "error_registro": "Error de registro", "otro": "Otro",
}
TOLERANCIA_PCT = 5.0  # diferencias menores al 5 % del esperado se marcan como dentro de tolerancia


def _f(v) -> float:
    return float(v or 0)


async def generar(db: AsyncSession, year: int, month: int, user_id: uuid.UUID) -> dict:
    period_service.validar_mes(year, month)
    await period_service.verificar_periodo_abierto(db, date(year, month, 1), "generar la conciliación")
    clave = periodo_txt(year, month)
    produccion, fuentes = await produccion_mensual(db, [(year, month)])
    if fuentes[clave] is None:
        raise BusinessRuleError(
            f"No hay producción de {period_service.nombre_periodo(year, month)}: importe la producción del Cubo "
            "o registre los exámenes antes de conciliar"
        )
    # Los exámenes que se remiten a otro laboratorio no consumen reactivos propios (migración 016)
    remitidos = (await parametros_pedido(db))["cups_no_procesados"]
    recetas = (await db.execute(
        select(ProcedureRecipe.product_id, ProcedureRecipe.procedure_id, ProcedureRecipe.quantity_per_test)
        .join(Procedure, Procedure.id == ProcedureRecipe.procedure_id)
        .where(ProcedureRecipe.is_required.is_(True), Procedure.processed_in_lab.is_(True),
               Procedure.cups_code.not_in(sorted(remitidos) or [""]))
    )).all()
    esperado: dict[int, float] = defaultdict(float)
    for pid, proc, q in recetas:
        esperado[pid] += produccion.get((proc, clave), 0) * float(q)

    fin = date(year + (month == 12), month % 12 + 1, 1)
    real = {pid: _f(q) for pid, q in (await db.execute(
        select(Lot.product_id, func.sum(InventoryMovement.quantity))
        .join(Lot, Lot.id == InventoryMovement.lot_id)
        .where(InventoryMovement.movement_type == "salida",
               InventoryMovement.created_at >= inicio_dia_sql(date(year, month, 1)),
               InventoryMovement.created_at < inicio_dia_sql(fin))
        .group_by(Lot.product_id)
    )).all()}
    costo = {pid: _f(c) for pid, c in (await db.execute(
        select(Lot.product_id, func.sum(Lot.initial_quantity * Lot.unit_cost) / func.nullif(func.sum(Lot.initial_quantity), 0))
        .group_by(Lot.product_id)
    )).all()}

    period = await period_service.obtener_o_crear(db, year, month)
    existentes = {r.product_id: r for r in (await db.execute(
        select(MonthlyReconciliation).where(MonthlyReconciliation.period_id == period.id))).scalars()}
    productos = {p.id: p for p in (await db.execute(
        select(Product).where(Product.id.in_(set(esperado) | set(real) | set(existentes))))).scalars()}

    pids = {pid for pid in set(esperado) | set(real) if round(esperado.get(pid, 0), 4) or round(real.get(pid, 0), 4)}
    for pid in pids:
        e, r = round(esperado.get(pid, 0), 4), round(real.get(pid, 0), 4)
        fila = existentes.pop(pid, None)
        if fila is None:
            fila = MonthlyReconciliation(period_id=period.id, product_id=pid)
            db.add(fila)
        fila.section_id = productos[pid].section_id
        fila.expected_consumption, fila.actual_consumption, fila.difference = e, r, round(r - e, 4)
        fila.unit_cost = costo.get(pid)
        fila.production_source = fuentes[clave]
    for sobrante in existentes.values():  # ya no tiene consumo: se elimina si no fue justificado
        if sobrante.justification is None:
            await db.delete(sobrante)
    await db.flush()
    data = await obtener(db, year, month)
    s = data["summary"]
    await registrar_auditoria(
        db, user_id=user_id, action="generate", entity_type="reconciliation", entity_id=period.id,
        new_values={"periodo": clave, "productos": s["products"], "con_diferencia": s["with_difference"],
                    "fuente": fuentes[clave]},
        description=(f"{await nombre_usuario(db, user_id)} generó la conciliación de "
                     f"{period_service.nombre_periodo(year, month)}: {s['products']} productos, "
                     f"{s['with_difference']} con diferencia fuera de tolerancia (producción "
                     f"{'importada' if fuentes[clave] == 'importada' else 'registrada en RehabLab'})."),
    )
    return data


async def obtener(db: AsyncSession, year: int, month: int) -> dict:
    period_service.validar_mes(year, month)
    period = (await db.execute(select(AccountingPeriod).where(
        AccountingPeriod.year == year, AccountingPeriod.month == month))).scalar_one_or_none()
    filas = []
    if period:
        rows = (await db.execute(
            select(MonthlyReconciliation, Product.name, Product.internal_code, MeasurementUnit.abbreviation,
                   LabSection.name, User.full_name)
            .join(Product, Product.id == MonthlyReconciliation.product_id)
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .outerjoin(LabSection, LabSection.id == MonthlyReconciliation.section_id)
            .outerjoin(User, User.id == MonthlyReconciliation.justified_by)
            .where(MonthlyReconciliation.period_id == period.id)
            .order_by(LabSection.name, Product.name)
        )).all()
        for r, name, code, unit, section, justifier in rows:
            e, real, d = _f(r.expected_consumption), _f(r.actual_consumption), _f(r.difference)
            pct = (d / e * 100) if e else None
            dentro = abs(d) < 1e-6 or (pct is not None and abs(pct) <= TOLERANCIA_PCT)
            filas.append({
                "id": r.id, "product_id": r.product_id, "product_name": name, "internal_code": code, "unit": unit,
                "section": section, "expected": e, "actual": real, "difference": d,
                "difference_pct": round(pct, 1) if pct is not None else None,
                "unit_cost": _f(r.unit_cost) if r.unit_cost is not None else None,
                "difference_value": round(d * _f(r.unit_cost), 2) if r.unit_cost is not None else None,
                "within_tolerance": dentro,
                "status": "ok" if dentro else ("justificada" if r.justification else "pendiente"),
                "justification_category": r.justification_category,
                "justification_label": CATEGORIAS.get(r.justification_category or ""),
                "justification": r.justification, "justified_by": justifier, "justified_at": r.justified_at,
                "production_source": r.production_source,
            })
    fuera = [f for f in filas if not f["within_tolerance"]]
    return {
        "period": periodo_txt(year, month), "label": period_service.nombre_periodo(year, month).capitalize(),
        "period_status": period.status if period else "abierto",
        "generated": bool(filas),
        "tolerance_pct": TOLERANCIA_PCT,
        "categories": [{"value": k, "label": v} for k, v in CATEGORIAS.items()],
        "rows": filas,
        "summary": {
            "products": len(filas),
            "with_difference": len(fuera),
            "pending": sum(1 for f in fuera if not f["justification"]),
            "justified": sum(1 for f in fuera if f["justification"]),
            "excess_value": round(sum(f["difference_value"] or 0 for f in filas if f["difference"] > 0), 2),
            "deficit_value": round(sum(f["difference_value"] or 0 for f in filas if f["difference"] < 0), 2),
        },
    }


async def justificar(db: AsyncSession, rec_id: int, data: JustifyIn, user_id: uuid.UUID) -> dict:
    r = await db.get(MonthlyReconciliation, rec_id)
    if r is None:
        raise NotFoundError("Fila de conciliación no encontrada")
    period = await db.get(AccountingPeriod, r.period_id)
    await period_service.verificar_periodo_abierto(db, date(period.year, period.month, 1), "justificar diferencias")
    antes = {"categoria": r.justification_category, "justificacion": r.justification}
    r.justification_category, r.justification = data.category, data.justification.strip()
    r.justified_by, r.justified_at = user_id, ahora_utc()
    await db.flush()
    product = await db.get(Product, r.product_id)
    await registrar_auditoria(
        db, user_id=user_id, action="justify", entity_type="reconciliation", entity_id=r.id,
        old_values=antes, new_values={"categoria": data.category, "justificacion": data.justification},
        description=(f"{await nombre_usuario(db, user_id)} justificó la diferencia de «{product.name}» en "
                     f"{period_service.nombre_periodo(period.year, period.month)} "
                     f"({_f(r.difference):+g}) como {CATEGORIAS[data.category].lower()}: {data.justification.strip()}"),
    )
    return next(f for f in (await obtener(db, period.year, period.month))["rows"] if f["id"] == r.id)


def dias_del_mes(year: int, month: int) -> int:
    return calendar.monthrange(year, month)[1]
