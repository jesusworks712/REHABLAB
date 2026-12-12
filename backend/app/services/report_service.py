"""Reportes exportables a Excel para gerencia y auditorías de habilitación.

Cada función arma un `Report` (datos + formato) y `generar_xlsx` lo convierte
en el archivo. Los datos salen de las mismas fuentes que el resto del sistema:
mv_current_stock (inventario), vw_kardex (movimientos), procedure_logs
(rentabilidad y costos reales), lots (vencimientos) y audit_log.
"""

import json
from datetime import date, timedelta

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.contract import Contract
from app.models.lot import Lot
from app.models.procedure import Procedure, ProcedureConsumptionDetail, ProcedureLog
from app.models.product import LabSection, MeasurementUnit, Product, Warehouse
from app.models.supplier import Supplier
from app.models.user import User
from app.services import lot_service
from app.services.exceptions import BusinessRuleError, NotFoundError
from app.services.profitability_service import CON_TARIFA, SIN_TARIFA, periodo
from app.services.views import mv_current_stock, vw_kardex
from app.utils.dates import hoy_bogota, inicio_dia_sql
from app.utils.excel import Col, Report, Sheet, build_xlsx

MOVIMIENTOS = {
    "entrada": "Entrada",
    "salida": "Salida",
    "ajuste_entrada": "Ajuste (+)",
    "ajuste_salida": "Ajuste (−)",
    "devolucion": "Devolución",
}
ACCIONES = {
    "create": "Creación", "update": "Modificación", "delete": "Eliminación", "login": "Inicio de sesión",
    "login_failed": "Intento fallido de inicio de sesión", "expire": "Vencimiento automático", "resolve": "Resolución",
    "entrada": "Entrada", "salida": "Salida", "ajuste_entrada": "Ajuste (+)", "ajuste_salida": "Ajuste (−)",
}


def _fmt(d: date) -> str:
    return d.strftime("%d/%m/%Y")


def _rango(fecha_inicio: date | None, fecha_fin: date | None, dias_defecto: int = 30) -> tuple[date, date]:
    """Rango obligatorio para reportes; por defecto los últimos `dias_defecto` días."""
    fin = fecha_fin or hoy_bogota()
    inicio = fecha_inicio or fin - timedelta(days=dias_defecto - 1)
    if fin < inicio:
        raise BusinessRuleError("La fecha final no puede ser anterior a la inicial")
    if (fin - inicio).days > 366 * 3:
        raise BusinessRuleError("El rango máximo de un reporte es de 3 años")
    return inicio, fin


async def nombre_laboratorio(db: AsyncSession) -> str:
    value = (await db.execute(text("SELECT value FROM system_config WHERE key = 'lab_name'"))).scalar()
    return value or "Laboratorio Clínico"


async def generar_xlsx(db: AsyncSession, report: Report) -> bytes:
    return build_xlsx(report, await nombre_laboratorio(db))


# --- 1. Inventario valorizado ---

async def reporte_inventario_valorizado(db: AsyncSession) -> Report:
    """Todos los productos activos con stock, costo promedio y valor, por sección."""
    hoy = hoy_bogota()
    rows = (
        await db.execute(
            select(mv_current_stock, Product.skylab_code, MeasurementUnit.abbreviation.label("unit"))
            .join(Product, Product.id == mv_current_stock.c.product_id)
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .order_by(mv_current_stock.c.section_name.nulls_last(), mv_current_stock.c.product_name)
        )
    ).mappings().all()
    data = [
        {
            **dict(r),
            "section_name": r["section_name"] or "Sin sección",
            "value": float(r["total_stock"] or 0) * float(r["weighted_avg_cost"] or 0),
        }
        for r in rows
    ]
    bajo = sum(1 for r in data if (r["stock_minimum"] or 0) > 0 and r["total_stock"] < r["stock_minimum"])
    return Report(
        title="Inventario valorizado",
        filename=f"inventario_valorizado_{hoy.isoformat()}.xlsx",
        filters=[f"Corte: {_fmt(hoy)} · Valorizado al costo promedio ponderado de los lotes disponibles"],
        sheets=[
            Sheet(
                name="Inventario",
                group_by="section_name",
                columns=[
                    Col("Código interno", "internal_code", width=14),
                    Col("Código referencia", "skylab_code", width=14),
                    Col("Producto", "product_name", width=40),
                    Col("Unidad", "unit", width=9),
                    Col("Stock actual", "total_stock", "qty"),
                    Col("Stock mínimo", "stock_minimum", "qty"),
                    Col("Lotes activos", "active_lots", "int"),
                    Col("Próximo vencimiento", "nearest_expiry", "date", width=14),
                    Col("Costo promedio", "weighted_avg_cost", "money", width=15),
                    Col("Valor total", "value", "money", width=17, total=True),
                ],
                rows=data,
                summary=[
                    ("Productos activos", len(data), "int"),
                    ("Productos con existencias", sum(1 for r in data if r["total_stock"] > 0), "int"),
                    ("Productos bajo stock mínimo", bajo, "int"),
                ],
            )
        ],
    )


# --- 2. Movimientos (kardex) ---

async def reporte_movimientos(
    db: AsyncSession, fecha_inicio: date | None, fecha_fin: date | None, product_id: int | None = None
) -> Report:
    inicio, fin = _rango(fecha_inicio, fecha_fin)
    filtros = [
        vw_kardex.c.movement_date >= inicio_dia_sql(inicio),
        vw_kardex.c.movement_date < inicio_dia_sql(fin + timedelta(days=1)),
    ]
    filtro_txt = f"Periodo: {_fmt(inicio)} a {_fmt(fin)}"
    if product_id:
        product = await db.get(Product, product_id)
        if product is None:
            raise NotFoundError("Producto no encontrado")
        filtros.append(vw_kardex.c.product_id == product_id)
        filtro_txt += f" · Producto: {product.name}"

    rows = (
        await db.execute(
            select(vw_kardex).where(*filtros).order_by(vw_kardex.c.movement_date, vw_kardex.c.movement_id)
        )
    ).mappings().all()
    data = [{**dict(r), "tipo": MOVIMIENTOS.get(r["movement_type"], r["movement_type"])} for r in rows]
    entradas = sum(float(r["total_value"] or 0) for r in rows if r["movement_type"] in ("entrada", "ajuste_entrada"))
    salidas = sum(float(r["total_value"] or 0) for r in rows if r["movement_type"] not in ("entrada", "ajuste_entrada"))
    return Report(
        title="Movimientos de inventario (kardex)",
        filename=f"movimientos_{inicio.isoformat()}_a_{fin.isoformat()}.xlsx",
        filters=[filtro_txt],
        sheets=[
            Sheet(
                name="Movimientos",
                columns=[
                    Col("Fecha y hora", "movement_date", "datetime", width=17),
                    Col("Código", "internal_code", width=12),
                    Col("Producto", "product_name", width=34),
                    Col("Lote", "lot_number", width=14),
                    Col("Tipo", "tipo", width=12),
                    Col("Cantidad", "quantity", "qty"),
                    Col("Costo unitario", "unit_cost_at_movement", "money", width=15),
                    Col("Valor", "total_value", "money", width=15),
                    Col("Documento", "reference_document", width=16),
                    Col("Motivo", "reason", width=30),
                    Col("Usuario", "performed_by", width=22),
                ],
                rows=data,
                summary=[
                    ("Movimientos", len(data), "int"),
                    ("Valor de entradas", entradas, "money"),
                    ("Valor de salidas", salidas, "money"),
                ],
            )
        ],
    )


# --- 3. Rentabilidad por contrato ---

async def reporte_rentabilidad(
    db: AsyncSession, fecha_inicio: date | None, fecha_fin: date | None, contract_id: int | None = None
) -> Report:
    inicio, fin = _rango(fecha_inicio, fecha_fin)
    filtros = periodo(inicio, fin)
    filtro_txt = f"Periodo: {_fmt(inicio)} a {_fmt(fin)}"
    if contract_id:
        contract = await db.get(Contract, contract_id)
        if contract is None:
            raise NotFoundError("Contrato no encontrado")
        filtros.append(ProcedureLog.contract_id == contract_id)
        filtro_txt += f" · Contrato: {contract.entity_name}"

    rows = (
        await db.execute(
            select(
                Contract.entity_name,
                Procedure.cups_code,
                Procedure.name,
                func.count(ProcedureLog.id),
                func.sum(ProcedureLog.agreed_rate),
                func.sum(ProcedureLog.total_cost),
                func.sum(ProcedureLog.margin),
            )
            .join(Contract, Contract.id == ProcedureLog.contract_id)
            .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
            .where(*filtros, CON_TARIFA)
            .group_by(Contract.entity_name, Procedure.cups_code, Procedure.name)
            .order_by(Contract.entity_name, func.sum(ProcedureLog.margin))
        )
    ).all()
    data = [
        {
            "entity": entity, "cups": cups, "name": name, "exams": n,
            "revenue": float(rev or 0), "cost": float(cost or 0), "margin": float(m or 0),
            "pct": float(m or 0) / float(rev) * 100 if rev else None,
        }
        for entity, cups, name, n, rev, cost, m in rows
    ]
    n_sin, costo_sin = (
        await db.execute(
            select(func.count(ProcedureLog.id), func.coalesce(func.sum(ProcedureLog.total_cost), 0)).where(*filtros, SIN_TARIFA)
        )
    ).one()
    perdida = [r for r in data if r["margin"] < 0]
    return Report(
        title="Rentabilidad por contrato",
        filename=f"rentabilidad_{inicio.isoformat()}_a_{fin.isoformat()}.xlsx",
        filters=[filtro_txt, "Datos reales: tarifa cobrada y costo guardado al registrar cada examen"],
        sheets=[
            Sheet(
                name="Rentabilidad",
                group_by="entity",
                columns=[
                    Col("Código CUPS", "cups", width=13),
                    Col("Procedimiento", "name", width=40),
                    Col("Exámenes", "exams", "int", total=True),
                    Col("Ingreso (tarifas)", "revenue", "money", width=17, total=True),
                    Col("Costo real", "cost", "money", width=17, total=True),
                    Col("Margen", "margin", "money", width=17, total=True),
                    Col("Rentabilidad", "pct", "pct", ratio=("margin", "revenue")),
                ],
                rows=data,
                summary=[
                    ("Procedimientos con pérdida", len(perdida), "int"),
                    ("Exámenes sin tarifa (particulares o sin tarifa pactada)", n_sin, "int"),
                    ("Costo de exámenes sin tarifa", float(costo_sin), "money"),
                ],
                notes=["Los exámenes sin tarifa tienen costo pero no ingreso registrado; no están incluidos en la tabla."],
            )
        ],
    )


# --- 4. Lotes por vencer ---

async def reporte_vencimientos(db: AsyncSession, dias: int = 30) -> Report:
    """Lotes con existencias que vencen en los próximos `dias` días, y los ya vencidos."""
    if not 1 <= dias <= 365:
        raise BusinessRuleError("Los días deben estar entre 1 y 365")
    hoy = hoy_bogota()
    rows = (
        await db.execute(
            select(Lot, Product.name, Product.internal_code, Warehouse.name, Supplier.business_name)
            .join(Product, Product.id == Lot.product_id)
            .outerjoin(Warehouse, Warehouse.id == Lot.warehouse_id)
            .outerjoin(Supplier, Supplier.id == Lot.supplier_id)
            .where(
                Lot.status.in_(("disponible", "cuarentena", "vencido")),
                Lot.current_quantity > 0,
                Lot.expiry_date <= hoy + timedelta(days=dias),
            )
            .order_by(Lot.expiry_date, Product.name)
        )
    ).all()
    data = []
    for lot, pname, code, warehouse, supplier in rows:
        d = (lot.expiry_date - hoy).days
        estado = "VENCIDO" if d < 0 else "Crítico (≤30 días)" if d <= 30 else "Alerta (≤60 días)" if d <= 60 else "Precaución"
        data.append({
            "product": pname, "code": code, "lot": lot.lot_number, "warehouse": warehouse, "supplier": supplier,
            "expiry": lot.expiry_date, "days": d, "estado": estado, "qty": float(lot.current_quantity),
            "unit_cost": float(lot.unit_cost), "value": float(lot.current_quantity) * float(lot.unit_cost),
        })
    vencidos = [r for r in data if r["days"] < 0]
    return Report(
        title=f"Lotes por vencer en los próximos {dias} días",
        filename=f"vencimientos_{dias}_dias_{hoy.isoformat()}.xlsx",
        filters=[f"Corte: {_fmt(hoy)} · Incluye lotes ya vencidos que aún tienen existencias"],
        sheets=[
            Sheet(
                name="Vencimientos",
                columns=[
                    Col("Producto", "product", width=34),
                    Col("Código", "code", width=12),
                    Col("Lote", "lot", width=14),
                    Col("Bodega", "warehouse", width=20),
                    Col("Proveedor", "supplier", width=24),
                    Col("Vence", "expiry", "date", width=12),
                    Col("Días", "days", "int", width=8),
                    Col("Estado", "estado", width=18),
                    Col("Cantidad", "qty", "qty"),
                    Col("Costo unitario", "unit_cost", "money", width=15),
                    Col("Valor en riesgo", "value", "money", width=17, total=True),
                ],
                rows=data,
                summary=[
                    ("Lotes en el reporte", len(data), "int"),
                    ("Lotes ya vencidos con existencias", len(vencidos), "int"),
                    ("Valor de lotes ya vencidos", sum(r["value"] for r in vencidos), "money"),
                ],
                empty_message=f"Ningún lote con existencias vence en los próximos {dias} días.",
            )
        ],
    )


# --- 5. Costos por procedimiento ---

async def reporte_costos_por_procedimiento(db: AsyncSession, fecha_inicio: date | None, fecha_fin: date | None) -> Report:
    """Desglose real (directo, mano de obra, indirectos) de los exámenes registrados."""
    inicio, fin = _rango(fecha_inicio, fecha_fin)
    rows = (
        await db.execute(
            select(
                Procedure.cups_code,
                Procedure.name,
                LabSection.name,
                func.count(ProcedureLog.id),
                func.sum(ProcedureLog.direct_material_cost),
                func.sum(ProcedureLog.labor_cost),
                func.sum(ProcedureLog.overhead_cost),
                func.sum(ProcedureLog.total_cost),
            )
            .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
            .outerjoin(LabSection, LabSection.id == Procedure.section_id)
            .where(*periodo(inicio, fin))
            .group_by(Procedure.cups_code, Procedure.name, LabSection.name)
            .order_by(func.sum(ProcedureLog.total_cost).desc())
        )
    ).all()
    data = []
    for cups, name, section, n, direct, labor, overhead, total in rows:
        direct, labor, overhead, total = (float(x or 0) for x in (direct, labor, overhead, total))
        data.append({
            "cups": cups, "name": name, "section": section, "exams": n, "direct": direct, "labor": labor,
            "overhead": overhead, "total": total, "avg": total / n if n else None,
            "direct_pct": direct / total * 100 if total else None,
            "labor_pct": labor / total * 100 if total else None,
            "overhead_pct": overhead / total * 100 if total else None,
        })
    return Report(
        title="Costos por procedimiento",
        filename=f"costos_procedimientos_{inicio.isoformat()}_a_{fin.isoformat()}.xlsx",
        filters=[f"Periodo: {_fmt(inicio)} a {_fmt(fin)} · Costos guardados al registrar cada examen"],
        sheets=[
            Sheet(
                name="Costos",
                columns=[
                    Col("Código CUPS", "cups", width=13),
                    Col("Procedimiento", "name", width=36),
                    Col("Sección", "section", width=18),
                    Col("Exámenes", "exams", "int", total=True),
                    Col("Insumos directos", "direct", "money", width=16, total=True),
                    Col("Mano de obra", "labor", "money", width=15, total=True),
                    Col("Indirectos", "overhead", "money", width=15, total=True),
                    Col("Costo total", "total", "money", width=16, total=True),
                    Col("Costo promedio por examen", "avg", "money", width=16, ratio=("total", "exams")),
                    Col("% insumos", "direct_pct", "pct", width=10, ratio=("direct", "total")),
                    Col("% mano de obra", "labor_pct", "pct", width=10, ratio=("labor", "total")),
                    Col("% indirectos", "overhead_pct", "pct", width=10, ratio=("overhead", "total")),
                ],
                rows=data,
            )
        ],
    )


# --- 6. Sugerencia de pedidos ---

async def sugerencia_pedidos(db: AsyncSession) -> Report:
    """Productos cuyo stock ÚTIL quedó bajo el mínimo, con cantidad sugerida, proveedor y último precio.

    Stock útil = lotes disponibles que no están vencidos ni vencen en menos de 30 días: lo que
    vence pronto se descarta y no alcanza para cubrir la demanda. Así un producto con stock
    aparentemente suficiente pero por vencer también aparece para pedir.
    Cantidad sugerida = stock máximo − stock útil; sin stock máximo, hasta el mínimo.
    Proveedor y precio: los del último lote recibido (la ficha del producto no tiene
    proveedor principal).
    """
    hoy = hoy_bogota()
    existencias = lot_service.existencias_por_producto(hoy)
    useful = func.coalesce(existencias.c.useful, 0)
    ultimo = (
        select(Lot.product_id, Lot.unit_cost, Lot.received_date, Supplier.business_name.label("supplier"))
        .outerjoin(Supplier, Supplier.id == Lot.supplier_id)
        .distinct(Lot.product_id)
        .order_by(Lot.product_id, Lot.received_date.desc(), Lot.id.desc())
        .subquery()
    )
    rows = (
        await db.execute(
            select(Product.name.label("product_name"), Product.internal_code, Product.skylab_code,
                   Product.stock_minimum, Product.stock_maximum, MeasurementUnit.abbreviation.label("unit"),
                   func.coalesce(existencias.c.physical, 0).label("physical_stock"), useful.label("useful_stock"),
                   ultimo.c.unit_cost, ultimo.c.received_date, ultimo.c.supplier)
            .outerjoin(existencias, existencias.c.product_id == Product.id)
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .outerjoin(ultimo, ultimo.c.product_id == Product.id)
            .where(Product.is_active.is_(True), Product.stock_minimum > 0, useful < Product.stock_minimum)
            .order_by(ultimo.c.supplier.nulls_last(), Product.name)
        )
    ).mappings().all()
    data = []
    for r in rows:
        util, minimo, maximo = float(r["useful_stock"]), float(r["stock_minimum"]), r["stock_maximum"]
        sugerida = (float(maximo) if maximo else minimo) - util
        precio = float(r["unit_cost"]) if r["unit_cost"] is not None else None
        data.append({
            **dict(r), "supplier": r["supplier"] or "Sin proveedor registrado", "suggested": sugerida,
            "not_useful": float(r["physical_stock"]) - util,
            "estimated": sugerida * precio if precio is not None else None,
            "basis": "Hasta el máximo" if maximo else "Hasta el mínimo (sin máximo definido)",
        })
    return Report(
        title="Sugerencia de pedidos",
        filename=f"sugerencia_pedidos_{hoy.isoformat()}.xlsx",
        filters=[f"Corte: {_fmt(hoy)} · Productos con stock útil (sin lo vencido ni lo que vence en < 30 días) por debajo del mínimo, agrupados por proveedor"],
        sheets=[
            Sheet(
                name="Pedidos",
                group_by="supplier",
                columns=[
                    Col("Producto", "product_name", width=34),
                    Col("Código", "internal_code", width=12),
                    Col("Código referencia", "skylab_code", width=14),
                    Col("Unidad", "unit", width=9),
                    Col("Existencias", "physical_stock", "qty"),
                    Col("Vencido o vence < 30 días", "not_useful", "qty", width=14),
                    Col("Stock útil", "useful_stock", "qty"),
                    Col("Stock mínimo", "stock_minimum", "qty"),
                    Col("Stock máximo", "stock_maximum", "qty"),
                    Col("Cantidad sugerida", "suggested", "qty", width=13),
                    Col("Base del cálculo", "basis", width=22),
                    Col("Último precio unitario", "unit_cost", "money", width=15),
                    Col("Última compra", "received_date", "date", width=13),
                    Col("Valor estimado", "estimated", "money", width=16, total=True),
                ],
                rows=data,
                notes=[
                    "Stock útil = existencias de lotes disponibles que no están vencidos ni vencen en menos de 30 días. "
                    "Lo vencido o por vencer se descarta y no cubre la demanda.",
                    "Proveedor y precio: los del último lote recibido de cada producto.",
                    "Productos sin lotes previos no tienen precio: el valor estimado queda vacío.",
                ],
                empty_message="Ningún producto tiene su stock útil por debajo del mínimo.",
            )
        ],
    )


# --- 7. Trazabilidad de exámenes (Res. 3100) ---

async def reporte_trazabilidad_examenes(db: AsyncSession, fecha_inicio: date | None, fecha_fin: date | None) -> Report:
    """Cada examen con fecha, procedimiento, paciente, operario y costo; y cada lote usado."""
    inicio, fin = _rango(fecha_inicio, fecha_fin)
    filtros = periodo(inicio, fin)
    examenes = (
        await db.execute(
            select(ProcedureLog, Procedure.cups_code, Procedure.name, Contract.entity_name, User.full_name)
            .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
            .outerjoin(Contract, Contract.id == ProcedureLog.contract_id)
            .outerjoin(User, User.id == ProcedureLog.performed_by)
            .where(*filtros)
            .order_by(ProcedureLog.performed_at, ProcedureLog.id)
        )
    ).all()
    exam_rows = [
        {
            "id": log.id, "at": log.performed_at, "cups": cups, "name": name, "patient": log.patient_identifier,
            "contract": entity or "Particular", "user": user, "direct": log.direct_material_cost, "labor": log.labor_cost,
            "overhead": log.overhead_cost, "total": log.total_cost, "rate": log.agreed_rate, "margin": log.margin,
        }
        for log, cups, name, entity, user in examenes
    ]
    consumo = (
        await db.execute(
            select(ProcedureConsumptionDetail, ProcedureLog.performed_at, Procedure.cups_code, Product.name, Lot.lot_number, Lot.expiry_date)
            .join(ProcedureLog, ProcedureLog.id == ProcedureConsumptionDetail.procedure_log_id)
            .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
            .join(Product, Product.id == ProcedureConsumptionDetail.product_id)
            .join(Lot, Lot.id == ProcedureConsumptionDetail.lot_id)
            .where(*filtros)
            .order_by(ProcedureLog.performed_at, ProcedureConsumptionDetail.procedure_log_id, ProcedureConsumptionDetail.id)
        )
    ).all()
    detail_rows = [
        {
            "exam": d.procedure_log_id, "at": at, "cups": cups, "product": pname, "lot": lot, "expiry": expiry,
            "qty": d.quantity_consumed, "unit_cost": d.unit_cost, "total": d.total_cost,
        }
        for d, at, cups, pname, lot, expiry in consumo
    ]
    return Report(
        title="Trazabilidad de exámenes",
        filename=f"trazabilidad_examenes_{inicio.isoformat()}_a_{fin.isoformat()}.xlsx",
        filters=[f"Periodo: {_fmt(inicio)} a {_fmt(fin)} · Resolución 3100 de 2019"],
        sheets=[
            Sheet(
                name="Exámenes",
                columns=[
                    Col("N° examen", "id", "int", width=10),
                    Col("Fecha y hora", "at", "datetime", width=17),
                    Col("Código CUPS", "cups", width=12),
                    Col("Procedimiento", "name", width=32),
                    Col("Paciente (código)", "patient", width=16),
                    Col("Contrato", "contract", width=22),
                    Col("Operario", "user", width=22),
                    Col("Insumos", "direct", "money", total=True),
                    Col("Mano de obra", "labor", "money", total=True),
                    Col("Indirectos", "overhead", "money", total=True),
                    Col("Costo total", "total", "money", total=True),
                    Col("Tarifa", "rate", "money", total=True),
                    Col("Margen", "margin", "money", total=True),
                ],
                rows=exam_rows,
                summary=[("Exámenes registrados", len(exam_rows), "int")],
            ),
            Sheet(
                name="Insumos por examen",
                columns=[
                    Col("N° examen", "exam", "int", width=10),
                    Col("Fecha y hora", "at", "datetime", width=17),
                    Col("Código CUPS", "cups", width=12),
                    Col("Insumo", "product", width=34),
                    Col("Lote", "lot", width=14),
                    Col("Vencimiento del lote", "expiry", "date", width=13),
                    Col("Cantidad", "qty", "qty"),
                    Col("Costo unitario", "unit_cost", "money", width=15),
                    Col("Costo", "total", "money", width=15, total=True),
                ],
                rows=detail_rows,
                notes=["Lote específico descontado por FEFO (primero en vencer, primero en salir) en cada examen."],
            ),
        ],
    )


# --- 8. Log de auditoría (Res. 3100) ---

ETIQUETAS_CAMPOS = {
    "name": "Nombre", "status": "Estado", "quantity": "Cantidad", "unit_price": "Precio unitario",
    "notes": "Notas", "reason": "Motivo", "lot_number": "Lote", "expiry_date": "Vencimiento",
    "stock_minimum": "Stock mínimo", "stock_maximum": "Stock máximo", "agreed_rate": "Tarifa",
    "is_active": "Activo", "total": "Total", "resolution": "Resolución",
}


def _resumen_cambios(old: dict | None, new: dict | None) -> str:
    """Cambios como 'Campo: antes → después' (legible, sin JSON crudo)."""
    def fmt(v):
        if v is None:
            return "—"
        if isinstance(v, bool):
            return "Sí" if v else "No"
        if isinstance(v, (dict, list)):
            return json.dumps(v, ensure_ascii=False, default=str)
        return str(v)

    old, new = old or {}, new or {}
    partes = []
    for key in list(dict.fromkeys([*old, *new])):
        label = ETIQUETAS_CAMPOS.get(key, key)
        if key in old and key in new:
            partes.append(f"{label}: {fmt(old[key])} → {fmt(new[key])}")
        elif key in new:
            partes.append(f"{label}: {fmt(new[key])}")
        else:
            partes.append(f"{label} (antes): {fmt(old[key])}")
    texto = " · ".join(partes)
    return texto if len(texto) <= 1000 else texto[:997] + "…"


CATEGORIAS_TXT = {
    "inventario": "Inventario", "examenes": "Exámenes", "costeo": "Costeo", "contratos": "Contratos",
    "pedidos": "Pedidos", "proveedores": "Proveedores", "usuarios": "Usuarios", "reportes": "Reportes",
}


async def reporte_auditoria(
    db: AsyncSession,
    role: str,
    fecha_inicio: date | None,
    fecha_fin: date | None,
    category: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    user_id=None,
    q: str | None = None,
) -> Report:
    """Log de auditoría con los mismos filtros (y el mismo alcance por rol) que la página."""
    from app.services import audit_service

    inicio, fin = _rango(fecha_inicio, fecha_fin)
    entries = await audit_service.filas_auditoria(
        db, role, fecha_inicio=inicio, fecha_fin=fin, category=category, entity_type=entity_type,
        entity_id=entity_id, action=None, user_id=user_id, q=q,
    )
    data = [
        {
            "at": e.created_at, "user": e.user_name or "Sistema", "email": e.user_email,
            "category": CATEGORIAS_TXT.get(e.category or "", e.entity_type),
            "description": e.description, "entity_id": e.entity_id, "ip": e.ip_address,
            "changes": _resumen_cambios(e.old_values, e.new_values),
        }
        for e in entries
    ]
    filtros = [f"Periodo: {_fmt(inicio)} a {_fmt(fin)}"]
    if category:
        filtros.append(f"Categoría: {CATEGORIAS_TXT.get(category, category)}")
    if entity_type:
        filtros.append(f"Entidad: {entity_type}" + (f" #{entity_id}" if entity_id else ""))
    if user_id:
        usuario = await db.get(User, user_id)
        filtros.append(f"Usuario: {usuario.full_name if usuario else user_id}")
    if q:
        filtros.append(f"Búsqueda: «{q}»")
    alcance = audit_service.categorias_permitidas(role)
    if len(alcance) < len(audit_service.CATEGORIAS):
        filtros.append("Alcance del rol: " + ", ".join(CATEGORIAS_TXT[c] for c in alcance))
    return Report(
        title="Log de auditoría",
        filename=f"auditoria_{inicio.isoformat()}_a_{fin.isoformat()}.xlsx",
        filters=[" · ".join(filtros), "Resolución 3100 de 2019 — trazabilidad de acciones del sistema"],
        sheets=[
            Sheet(
                name="Auditoría",
                columns=[
                    Col("Fecha y hora", "at", "datetime", width=17),
                    Col("Usuario", "user", width=24),
                    Col("Correo", "email", width=26),
                    Col("Categoría", "category", width=13),
                    Col("Descripción", "description", width=60),
                    Col("ID", "entity_id", width=8),
                    Col("IP", "ip", width=14),
                    Col("Cambios (antes → después)", "changes", width=60),
                ],
                rows=data,
                summary=[("Registros", len(data), "int")],
                notes=["Máximo 50.000 registros por archivo; si se alcanza, acote el periodo."] if len(data) >= 50_000 else [],
            )
        ],
    )
