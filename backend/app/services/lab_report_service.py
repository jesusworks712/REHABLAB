"""Reportes del flujo del laboratorio: informe FPI para contabilidad, costo por prueba,
consumo por sección y valorización del inventario por proveedor.

Cada reporte tiene `*_datos` (JSON para la pantalla) y `*_excel` (Report para descargar).
"""

import calendar
from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.contract import Contract, ContractProcedureRate
from app.models.inventory import InventoryMovement
from app.models.lab import IncidentType, ReagentRequest, ReagentRequestDelivery, ReagentRequestItem
from app.models.lot import Lot
from app.models.procedure import Procedure, ProcedureConsumptionDetail, ProcedureLog
from app.models.product import LabSection, MeasurementUnit, Product
from app.models.purchase import PurchaseOrder, PurchaseOrderItem
from app.models.supplier import Supplier, SupplierIncident
from app.services import costing_service, period_service, recipe_service
from app.services.supplier_service import SEVERIDADES, TIPOS_INCIDENTE
from app.services.exceptions import BusinessRuleError
from app.utils.dates import hoy_bogota, inicio_dia_sql
from app.utils.excel import Col, Report, Sheet

ENTRADAS = ("entrada", "ajuste_entrada", "devolucion", "traslado_entrada")
SALIDAS = ("salida", "ajuste_salida", "traslado_salida")
PENDIENTE = "Pendiente de validar"


def _f(v) -> float:
    return float(v or 0)


def _signo():
    return case((InventoryMovement.movement_type.in_(ENTRADAS), InventoryMovement.quantity), else_=-InventoryMovement.quantity)


def _limites(year: int, month: int) -> tuple[date, date]:
    period_service.validar_mes(year, month)
    return date(year, month, 1), date(year + (month == 12), month % 12 + 1, 1)


# --- Informe FPI para contabilidad ------------------------------------------------------------------

async def _stock_al(db: AsyncSession, corte: date) -> dict[int, tuple[float, float]]:
    """Existencias (cantidad, valor) por producto al inicio del día `corte`, reconstruidas desde
    los movimientos (valor al costo de cada lote)."""
    rows = (await db.execute(
        select(Lot.product_id, func.sum(_signo()), func.sum(_signo() * Lot.unit_cost))
        .join(Lot, Lot.id == InventoryMovement.lot_id)
        .where(InventoryMovement.created_at < inicio_dia_sql(corte))
        .group_by(Lot.product_id)
    )).all()
    return {pid: (_f(q), _f(v)) for pid, q, v in rows}


SIN_CODIGO = "Sin código (anteriores)"


async def _incidentes_fpi(db: AsyncSession, inicio: date, fin: date, proveedores_compra: dict[str, str | None]) -> dict:
    """Incidentes del mes con su código de incidente: detalle, conteo por categoría y por código, y la
    evaluación de cada proveedor (PROV0000 si tuvo compras y ningún incidente)."""
    rows = (await db.execute(
        select(SupplierIncident, Supplier.business_name, Supplier.nit, PurchaseOrder.order_number, IncidentType)
        .join(Supplier, Supplier.id == SupplierIncident.supplier_id)
        .outerjoin(PurchaseOrder, PurchaseOrder.id == SupplierIncident.order_id)
        .outerjoin(IncidentType, IncidentType.id == SupplierIncident.incident_type_id)
        .where(SupplierIncident.created_at >= inicio_dia_sql(inicio), SupplierIncident.created_at < inicio_dia_sql(fin))
        .order_by(SupplierIncident.created_at)
    )).all()
    detalle = []
    for i, prov, nit, po, t in rows:
        detalle.append({
            "date": i.created_at, "supplier": prov, "nit": nit,
            "code": t.code if t else SIN_CODIGO, "category": t.category if t else "Sin clasificar",
            "sub_criterion": t.sub_criterion if t else TIPOS_INCIDENTE.get(i.incident_type, i.incident_type).capitalize(),
            "severity": SEVERIDADES.get(i.severity, i.severity).capitalize(), "description": i.description,
            "order_number": po, "status": "Resuelto" if i.resolved_at else "Abierto",
        })

    catalogo = (await db.execute(
        select(IncidentType).where(IncidentType.is_active.is_(True), IncidentType.category != "Ninguno")
        .order_by(IncidentType.code)
    )).scalars().all()
    conteo: dict[str, int] = defaultdict(int)
    for d in detalle:
        conteo[d["code"]] += 1
    por_codigo = [{"code": t.code, "category": t.category, "sub_criterion": t.sub_criterion, "count": conteo[t.code]}
                  for t in catalogo]
    if conteo[SIN_CODIGO]:
        por_codigo.append({"code": SIN_CODIGO, "category": "Sin clasificar",
                           "sub_criterion": "Incidentes anteriores al catálogo actual", "count": conteo[SIN_CODIGO]})
    por_categoria = {c: sum(1 for d in detalle if d["category"] == c) for c in ("Oportunidad", "Calidad")}
    if conteo[SIN_CODIGO]:
        por_categoria["Sin clasificar"] = conteo[SIN_CODIGO]

    proveedores: dict[str, dict] = {
        nombre: {"supplier": nombre, "nit": nit, "oportunidad": 0, "calidad": 0, "otros": 0, "codes": defaultdict(int)}
        for nombre, nit in proveedores_compra.items() if nombre != "Sin proveedor"
    }
    for d in detalle:
        p = proveedores.setdefault(d["supplier"], {"supplier": d["supplier"], "nit": d["nit"], "oportunidad": 0,
                                                    "calidad": 0, "otros": 0, "codes": defaultdict(int)})
        key = {"Oportunidad": "oportunidad", "Calidad": "calidad"}.get(d["category"], "otros")
        p[key] += 1
        p["codes"][d["code"]] += 1
    evaluacion = []
    for p in sorted(proveedores.values(), key=lambda x: x["supplier"]):
        total = p["oportunidad"] + p["calidad"] + p["otros"]
        codigos = ", ".join(f"{c} ×{n}" if n > 1 else c for c, n in sorted(p["codes"].items()))
        evaluacion.append({**p, "total": total, "codes": codigos or "PROV0000 — No presenta incidentes"})
    return {"incidents": detalle, "incidents_by_category": por_categoria, "incidents_by_code": por_codigo,
            "supplier_evaluation": evaluacion}


async def fpi_datos(db: AsyncSession, year: int, month: int) -> dict:
    inicio, fin = _limites(year, month)
    ini, fin_stock = await _stock_al(db, inicio), await _stock_al(db, fin)
    movs = (await db.execute(
        select(Lot.product_id, InventoryMovement.movement_type, func.sum(InventoryMovement.quantity),
               func.sum(InventoryMovement.quantity * Lot.unit_cost))
        .join(Lot, Lot.id == InventoryMovement.lot_id)
        .where(InventoryMovement.created_at >= inicio_dia_sql(inicio), InventoryMovement.created_at < inicio_dia_sql(fin))
        .group_by(Lot.product_id, InventoryMovement.movement_type)
    )).all()
    por_mov: dict[int, dict[str, tuple[float, float]]] = defaultdict(dict)
    for pid, tipo, q, v in movs:
        por_mov[pid][tipo] = (_f(q), _f(v))

    compras_rows = (await db.execute(
        select(InventoryMovement.created_at, Supplier.business_name, Supplier.nit, Lot.invoice_number,
               InventoryMovement.reference_document, Product.name, Lot.lot_number, InventoryMovement.quantity,
               Lot.unit_cost, PurchaseOrder.tax_rate, PurchaseOrder.order_number)
        .join(Lot, Lot.id == InventoryMovement.lot_id)
        .join(Product, Product.id == Lot.product_id)
        .outerjoin(Supplier, Supplier.id == Lot.supplier_id)
        .outerjoin(PurchaseOrderItem, PurchaseOrderItem.id == Lot.purchase_order_item_id)
        .outerjoin(PurchaseOrder, PurchaseOrder.id == PurchaseOrderItem.order_id)
        .where(InventoryMovement.movement_type == "entrada",
               InventoryMovement.created_at >= inicio_dia_sql(inicio), InventoryMovement.created_at < inicio_dia_sql(fin))
        .order_by(Supplier.business_name, InventoryMovement.created_at)
    )).all()
    compras = []
    for fecha_mov, prov, nit, fac, ref, prod, lote, q, costo, iva_pct, po in compras_rows:
        sub = _f(q) * _f(costo)
        iva = sub * _f(iva_pct) / 100 if iva_pct is not None else None
        compras.append({
            "date": fecha_mov, "supplier": prov or "Sin proveedor", "nit": nit, "invoice": fac or ref or PENDIENTE,
            "order_number": po, "product": prod, "lot_number": lote, "quantity": _f(q), "unit_cost": _f(costo),
            "subtotal": round(sub, 2), "tax_rate": _f(iva_pct) if iva_pct is not None else None,
            "tax": round(iva, 2) if iva is not None else None,
            "total": round(sub + (iva or 0), 2), "tax_status": "pedido" if iva_pct is not None else PENDIENTE,
        })
    proveedores: dict[str, dict] = {}
    for c in compras:
        p = proveedores.setdefault(c["supplier"], {"supplier": c["supplier"], "nit": c["nit"], "invoices": set(),
                                                    "subtotal": 0.0, "tax": 0.0, "total": 0.0, "tax_pending": 0})
        p["invoices"].add(c["invoice"])
        p["subtotal"] += c["subtotal"]
        p["tax"] += c["tax"] or 0
        p["total"] += c["total"]
        p["tax_pending"] += c["tax"] is None
    por_proveedor = [{**p, "invoices": len(p["invoices"]), "subtotal": round(p["subtotal"], 2),
                      "tax": round(p["tax"], 2), "total": round(p["total"], 2)} for p in proveedores.values()]

    pids = set(ini) | set(fin_stock) | set(por_mov)
    info = {r.id: r for r in (await db.execute(
        select(Product.id, Product.name, Product.internal_code, MeasurementUnit.abbreviation.label("unit"),
               LabSection.name.label("section"))
        .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
        .outerjoin(LabSection, LabSection.id == Product.section_id)
        .where(Product.id.in_(pids))
    )).all()} if pids else {}
    inventario = []
    for pid in pids:
        m = por_mov.get(pid, {})
        q0, v0 = ini.get(pid, (0.0, 0.0))
        q1, v1 = fin_stock.get(pid, (0.0, 0.0))
        comp = m.get("entrada", (0.0, 0.0))
        cons = m.get("salida", (0.0, 0.0))
        perd = m.get("ajuste_salida", (0.0, 0.0))
        aj = m.get("ajuste_entrada", (0.0, 0.0))
        if not any((q0, q1, comp[0], cons[0], perd[0], aj[0])):
            continue
        inventario.append({
            "product_id": pid, "product": info[pid].name, "internal_code": info[pid].internal_code,
            "unit": info[pid].unit, "section": info[pid].section or "Sin sección",
            "opening_qty": round(q0, 4), "opening_value": round(v0, 2),
            "purchases_qty": round(comp[0], 4), "purchases_value": round(comp[1], 2),
            "consumption_qty": round(cons[0], 4), "consumption_value": round(cons[1], 2),
            "losses_qty": round(perd[0], 4), "losses_value": round(perd[1], 2),
            "adjustments_value": round(aj[1] + m.get("devolucion", (0, 0))[1], 2),
            "closing_qty": round(q1, 4), "closing_value": round(v1, 2),
        })
    inventario.sort(key=lambda r: (r["section"], r["product"]))
    incidentes = await _incidentes_fpi(db, inicio, fin, {p["supplier"]: p["nit"] for p in por_proveedor})
    tot = lambda k: round(sum(r[k] for r in inventario), 2)  # noqa: E731
    return {
        "period": f"{year}-{month:02d}", "label": period_service.nombre_periodo(year, month).capitalize(),
        "period_status": "cerrado" if await period_service.esta_cerrado(db, inicio) else "abierto",
        "totals": {
            "opening_value": tot("opening_value"), "purchases_value": tot("purchases_value"),
            "consumption_value": tot("consumption_value"), "losses_value": tot("losses_value"),
            "closing_value": tot("closing_value"),
            "purchases_subtotal": round(sum(c["subtotal"] for c in compras), 2),
            "purchases_tax": round(sum(c["tax"] or 0 for c in compras), 2),
            "purchases_total": round(sum(c["total"] for c in compras), 2),
            "tax_pending_lines": sum(1 for c in compras if c["tax"] is None),
        },
        "by_supplier": sorted(por_proveedor, key=lambda p: -p["total"]),
        "purchases": compras,
        "inventory": inventario,
        **incidentes,
        "notes": [
            "Stock inicial y final reconstruidos desde los movimientos, valorizados al costo de cada lote.",
            "IVA tomado del pedido de compra. Las entradas sin pedido muestran el IVA como «Pendiente de validar»: "
            "verifíquelo contra la factura (el sistema no lo inventa).",
        ],
    }


async def fpi_excel(db: AsyncSession, year: int, month: int) -> Report:
    d = await fpi_datos(db, year, month)
    t = d["totals"]
    return Report(
        title=f"Informe FPI — {d['label']}",
        filename=f"informe_fpi_{d['period']}.xlsx",
        filters=[f"Período: {d['label']} ({'cerrado' if d['period_status'] == 'cerrado' else 'abierto: puede cambiar'})"],
        sheets=[
            Sheet(name="Resumen proveedores", columns=[
                Col("Proveedor", "supplier", width=36), Col("NIT", "nit", width=14), Col("Facturas", "invoices", "int"),
                Col("Subtotal", "subtotal", "money", width=16, total=True), Col("IVA", "tax", "money", width=14, total=True),
                Col("Total", "total", "money", width=16, total=True), Col("Líneas IVA pendiente", "tax_pending", "int"),
            ], rows=d["by_supplier"], summary=[
                ("Stock inicial", t["opening_value"], "money"), ("Compras (sin IVA)", t["purchases_value"], "money"),
                ("Consumo", t["consumption_value"], "money"), ("Pérdidas (descartes)", t["losses_value"], "money"),
                ("Stock final", t["closing_value"], "money"),
            ], notes=d["notes"]),
            Sheet(name="Compras", group_by="supplier", columns=[
                Col("Fecha", "date", "datetime", width=16), Col("Factura", "invoice", width=16), Col("Pedido", "order_number", width=14),
                Col("Producto", "product", width=36), Col("Lote", "lot_number", width=14), Col("Cantidad", "quantity", "qty"),
                Col("Costo unitario", "unit_cost", "money", width=14), Col("Subtotal", "subtotal", "money", width=15, total=True),
                Col("IVA %", "tax_rate", "qty", width=8), Col("IVA", "tax", "money", width=13, total=True),
                Col("Total", "total", "money", width=15, total=True),
            ], rows=d["purchases"]),
            Sheet(name="Inventario", group_by="section", columns=[
                Col("Código", "internal_code", width=12), Col("Producto", "product", width=36), Col("Unidad", "unit", width=8),
                Col("Stock inicial", "opening_qty", "qty"), Col("Valor inicial", "opening_value", "money", total=True),
                Col("Compras", "purchases_qty", "qty"), Col("Valor compras", "purchases_value", "money", total=True),
                Col("Consumo", "consumption_qty", "qty"), Col("Valor consumo", "consumption_value", "money", total=True),
                Col("Pérdidas", "losses_qty", "qty"), Col("Valor pérdidas", "losses_value", "money", total=True),
                Col("Stock final", "closing_qty", "qty"), Col("Valor final", "closing_value", "money", total=True),
            ], rows=d["inventory"]),
            Sheet(name="Incidentes", group_by="category", columns=[
                Col("Fecha", "date", "datetime", width=16), Col("Proveedor", "supplier", width=30), Col("NIT", "nit", width=14),
                Col("Código", "code", width=14), Col("Sub criterio", "sub_criterion", width=48),
                Col("Severidad", "severity", width=10), Col("Pedido", "order_number", width=14),
                Col("Descripción", "description", width=50), Col("Estado", "status", width=10),
            ], rows=d["incidents"], summary=[(f"Incidentes de {c}", n, "int") for c, n in d["incidents_by_category"].items()],
                empty_message="No se registraron incidentes de proveedores en el período."),
            Sheet(name="Incidentes por código", group_by="category", columns=[
                Col("Código", "code", width=14), Col("Sub criterio", "sub_criterion", width=70),
                Col("Incidentes", "count", "int", total=True),
            ], rows=d["incidents_by_code"]),
            Sheet(name="Evaluación proveedores", columns=[
                Col("Proveedor", "supplier", width=36), Col("NIT", "nit", width=14),
                Col("Oportunidad", "oportunidad", "int", total=True), Col("Calidad", "calidad", "int", total=True),
                Col("Sin código", "otros", "int", total=True), Col("Total", "total", "int", total=True),
                Col("Códigos incidente", "codes", width=40),
            ], rows=d["supplier_evaluation"], notes=[
                "Proveedores con compras o incidentes en el período. Sin incidentes = PROV0000 (No presenta incidentes)."
            ]),
        ],
    )


# --- Costo por prueba ------------------------------------------------------------------------------

async def costo_por_prueba_datos(db: AsyncSession, section_id: int | None = None) -> dict:
    q = select(Procedure).where(Procedure.is_active.is_(True)).order_by(Procedure.cups_code)
    if section_id:
        q = q.where(Procedure.section_id == section_id)
    procs = (await db.execute(q)).scalars().all()
    ids = [p.id for p in procs]
    directos, insumos = await recipe_service.costos_directos(db, ids)
    asignado = await costing_service._asignado(db, ids)  # noqa: SLF001 — mismo cálculo del costeo
    hoy = hoy_bogota()
    tarifas = dict((await db.execute(
        select(ContractProcedureRate.procedure_id, func.avg(ContractProcedureRate.agreed_rate))
        .join(Contract, Contract.id == ContractProcedureRate.contract_id)
        .where(Contract.status == "activo", ContractProcedureRate.effective_from <= hoy,
               (ContractProcedureRate.effective_to.is_(None)) | (ContractProcedureRate.effective_to >= hoy),
               ContractProcedureRate.procedure_id.in_(ids))
        .group_by(ContractProcedureRate.procedure_id)
    )).all()) if ids else {}
    secciones = dict((await db.execute(select(LabSection.id, LabSection.name))).all())
    filas = []
    for p in procs:
        d = directos.get(p.id, 0.0)
        mo, ind = asignado.get(p.id, (0.0, 0.0))
        total = d + mo + ind
        tarifa = _f(tarifas[p.id]) if p.id in tarifas else None
        margen = tarifa - total if tarifa is not None else None
        pct = margen / tarifa * 100 if tarifa else None
        filas.append({
            "procedure_id": p.id, "cups_code": p.cups_code, "name": p.name, "section": secciones.get(p.section_id) or "Sin sección",
            "direct_cost": round(d, 2), "labor_cost": round(mo, 2), "overhead_cost": round(ind, 2), "total_cost": round(total, 2),
            "supplies": insumos.get(p.id, 0), "avg_rate": round(tarifa, 2) if tarifa is not None else None,
            "margin": round(margen, 2) if margen is not None else None, "margin_pct": round(pct, 1) if pct is not None else None,
            "status": "sin_receta" if not insumos.get(p.id) else ("sin_tarifa" if tarifa is None else ("rentable" if margen >= 0 else "perdida")),
        })
    return {
        "rows": filas,
        "summary": {
            "procedures": len(filas), "profitable": sum(1 for f in filas if f["status"] == "rentable"),
            "losing": sum(1 for f in filas if f["status"] == "perdida"),
            "without_recipe": sum(1 for f in filas if f["status"] == "sin_receta"),
            "without_rate": sum(1 for f in filas if f["status"] == "sin_tarifa"),
        },
        "note": "Costo estimado con la receta actual (último costo de cada insumo) + mano de obra + indirectos. "
                "Tarifa promedio de los contratos activos vigentes hoy.",
    }


async def costo_por_prueba_excel(db: AsyncSession, section_id: int | None = None) -> Report:
    d = await costo_por_prueba_datos(db, section_id)
    estado = {"rentable": "Rentable", "perdida": "A pérdida", "sin_receta": PENDIENTE + " (sin receta)", "sin_tarifa": "Sin tarifa"}
    rows = [{**r, "status_txt": estado[r["status"]]} for r in d["rows"]]
    return Report(
        title="Costo por prueba", filename=f"costo_por_prueba_{hoy_bogota().isoformat()}.xlsx",
        filters=[f"Corte: {hoy_bogota():%d/%m/%Y}"],
        sheets=[Sheet(name="Costo por prueba", group_by="section", columns=[
            Col("CUPS", "cups_code", width=10), Col("Procedimiento", "name", width=38),
            Col("Insumos", "direct_cost", "money", width=13), Col("Mano de obra", "labor_cost", "money", width=13),
            Col("Indirectos", "overhead_cost", "money", width=13), Col("Costo total", "total_cost", "money", width=14),
            Col("Tarifa promedio", "avg_rate", "money", width=14), Col("Margen", "margin", "money", width=13),
            Col("Margen %", "margin_pct", "pct", width=10), Col("Estado", "status_txt", width=18),
        ], rows=rows, notes=[d["note"]])],
    )


# --- Consumo por sección ---------------------------------------------------------------------------

async def consumo_seccion_datos(db: AsyncSession, year: int, month: int) -> dict:
    inicio, fin = _limites(year, month)
    rows = (await db.execute(
        select(LabSection.name, Product.id, Product.name, MeasurementUnit.abbreviation,
               func.sum(case((InventoryMovement.movement_type == "salida", InventoryMovement.quantity), else_=0)),
               func.sum(case((InventoryMovement.movement_type == "salida", InventoryMovement.quantity * Lot.unit_cost), else_=0)),
               func.sum(case((InventoryMovement.movement_type == "ajuste_salida", InventoryMovement.quantity * Lot.unit_cost), else_=0)))
        .join(Lot, Lot.id == InventoryMovement.lot_id)
        .join(Product, Product.id == Lot.product_id)
        .outerjoin(LabSection, LabSection.id == Product.section_id)
        .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
        .where(InventoryMovement.movement_type.in_(("salida", "ajuste_salida")),
               InventoryMovement.created_at >= inicio_dia_sql(inicio), InventoryMovement.created_at < inicio_dia_sql(fin))
        .group_by(LabSection.name, Product.id, Product.name, MeasurementUnit.abbreviation)
    )).all()
    productos, secciones = [], defaultdict(lambda: {"value": 0.0, "losses": 0.0, "products": 0})
    for sec, pid, name, unit, q, v, perd in rows:
        s = sec or "Sin sección"
        productos.append({"section": s, "product_id": pid, "product": name, "unit": unit, "quantity": round(_f(q), 4),
                          "value": round(_f(v), 2), "losses_value": round(_f(perd), 2)})
        secciones[s]["value"] += _f(v)
        secciones[s]["losses"] += _f(perd)
        secciones[s]["products"] += 1
    total = sum(x["value"] for x in secciones.values())
    return {
        "period": f"{year}-{month:02d}", "label": period_service.nombre_periodo(year, month).capitalize(),
        "by_section": sorted(({"section": k, "value": round(v["value"], 2), "losses_value": round(v["losses"], 2),
                               "products": v["products"], "share_pct": round(v["value"] / total * 100, 1) if total else 0}
                              for k, v in secciones.items()), key=lambda x: -x["value"]),
        "products": sorted(productos, key=lambda x: (x["section"], -x["value"])),
        "total_value": round(total, 2),
    }


async def consumo_seccion_excel(db: AsyncSession, year: int, month: int) -> Report:
    d = await consumo_seccion_datos(db, year, month)
    return Report(
        title=f"Consumo por sección — {d['label']}", filename=f"consumo_por_seccion_{d['period']}.xlsx",
        filters=[f"Período: {d['label']} · Salidas de inventario valorizadas al costo del lote"],
        sheets=[
            Sheet(name="Por sección", columns=[
                Col("Sección", "section", width=28), Col("Productos", "products", "int"),
                Col("Consumo", "value", "money", width=16, total=True), Col("Pérdidas", "losses_value", "money", width=14, total=True),
                Col("Participación %", "share_pct", "pct", width=14),
            ], rows=d["by_section"]),
            Sheet(name="Por producto", group_by="section", columns=[
                Col("Producto", "product", width=40), Col("Unidad", "unit", width=8), Col("Cantidad", "quantity", "qty"),
                Col("Consumo", "value", "money", width=16, total=True), Col("Pérdidas", "losses_value", "money", width=14, total=True),
            ], rows=d["products"]),
        ],
    )


# --- Valorización por proveedor --------------------------------------------------------------------

async def valorizacion_proveedor_datos(db: AsyncSession) -> dict:
    rows = (await db.execute(
        select(Supplier.id, Supplier.business_name, func.count(func.distinct(Lot.product_id)), func.count(Lot.id),
               func.sum(Lot.current_quantity * Lot.unit_cost),
               func.sum(case((Lot.expiry_date < hoy_bogota() + timedelta(days=90), Lot.current_quantity * Lot.unit_cost), else_=0)))
        .select_from(Lot).outerjoin(Supplier, Supplier.id == Lot.supplier_id)
        .where(Lot.status.in_(("disponible", "cuarentena", "vencido")), Lot.current_quantity > 0)
        .group_by(Supplier.id, Supplier.business_name)
    )).all()
    total = sum(_f(r[4]) for r in rows)
    data = sorted(({"supplier_id": sid, "supplier": name or "Sin proveedor", "products": np, "lots": nl,
                    "value": round(_f(v), 2), "value_at_risk": round(_f(riesgo), 2),
                    "share_pct": round(_f(v) / total * 100, 1) if total else 0}
                   for sid, name, np, nl, v, riesgo in rows), key=lambda x: -x["value"])
    return {"rows": data, "total_value": round(total, 2), "cutoff": hoy_bogota()}


async def valorizacion_proveedor_excel(db: AsyncSession) -> Report:
    d = await valorizacion_proveedor_datos(db)
    return Report(
        title="Valorización del inventario por proveedor", filename=f"valorizacion_proveedor_{hoy_bogota().isoformat()}.xlsx",
        filters=[f"Corte: {hoy_bogota():%d/%m/%Y} · Existencias físicas al costo de cada lote"],
        sheets=[Sheet(name="Por proveedor", columns=[
            Col("Proveedor", "supplier", width=36), Col("Productos", "products", "int"), Col("Lotes", "lots", "int"),
            Col("Valor", "value", "money", width=17, total=True), Col("Vence en ≤ 90 días", "value_at_risk", "money", width=17, total=True),
            Col("Participación %", "share_pct", "pct", width=14),
        ], rows=d["rows"])],
    )


def validar_periodo(year: int, month: int) -> None:
    if (year, month) > (hoy_bogota().year, hoy_bogota().month):
        raise BusinessRuleError("El período no puede ser futuro")
    calendar.monthrange(year, month)


# ---------------------------------------------------------------- Flujo cruzado

async def reporte_flujo_cruzado(db: AsyncSession, year: int, month: int, section_id: int | None = None) -> dict:
    """Conciliación cruzada: exámenes registrados vs. reactivos entregados por bodega.

    Por sección y producto, compara:
    - consumo_examenes: cantidad descontada por FEFO al registrar exámenes
    - entregado_bodega: cantidad entregada por Jair vía solicitudes
    - diferencia: entregado_bodega − consumo_examenes (positivo = sobrante, negativo = falta)
    """
    validar_periodo(year, month)
    inicio = date(year, month, 1)
    _, ultimo_dia = calendar.monthrange(year, month)
    fin = date(year, month, ultimo_dia)

    # Consumo real de exámenes (procedure_consumption_detail) en el período
    q_examenes = (
        select(
            Product.id.label("product_id"),
            Product.name.label("product_name"),
            LabSection.id.label("section_id"),
            LabSection.name.label("section_name"),
            func.sum(ProcedureConsumptionDetail.quantity_consumed).label("consumo_examenes"),
        )
        .select_from(ProcedureConsumptionDetail)
        .join(ProcedureLog, ProcedureLog.id == ProcedureConsumptionDetail.procedure_log_id)
        .join(Product, Product.id == ProcedureConsumptionDetail.product_id)
        .outerjoin(LabSection, LabSection.id == ProcedureLog.section_id)
        .where(
            func.date(ProcedureLog.performed_at) >= inicio,
            func.date(ProcedureLog.performed_at) <= fin,
        )
    )
    if section_id:
        q_examenes = q_examenes.where(ProcedureLog.section_id == section_id)
    q_examenes = q_examenes.group_by(Product.id, Product.name, LabSection.id, LabSection.name)

    # Entregas de bodega (reagent_request_deliveries) en el período
    q_entregas = (
        select(
            Product.id.label("product_id"),
            Product.name.label("product_name"),
            LabSection.id.label("section_id"),
            LabSection.name.label("section_name"),
            func.sum(ReagentRequestDelivery.quantity).label("entregado_bodega"),
        )
        .select_from(ReagentRequestDelivery)
        .join(ReagentRequestItem, ReagentRequestItem.id == ReagentRequestDelivery.item_id)
        .join(ReagentRequest, ReagentRequest.id == ReagentRequestItem.request_id)
        .join(Product, Product.id == ReagentRequestItem.product_id)
        .outerjoin(LabSection, LabSection.id == ReagentRequest.section_id)
        .where(
            ReagentRequest.status == "entregada",
            func.date(ReagentRequest.resolved_at) >= inicio,
            func.date(ReagentRequest.resolved_at) <= fin,
        )
    )
    if section_id:
        q_entregas = q_entregas.where(ReagentRequest.section_id == section_id)
    q_entregas = q_entregas.group_by(Product.id, Product.name, LabSection.id, LabSection.name)

    rows_examenes = {(r.product_id, r.section_id): r for r in (await db.execute(q_examenes)).all()}
    rows_entregas = {(r.product_id, r.section_id): r for r in (await db.execute(q_entregas)).all()}

    # Unir los dos conjuntos
    all_keys = set(rows_examenes) | set(rows_entregas)
    filas = []
    for pid, sid in sorted(all_keys, key=lambda k: (k[1] or 0, k[0])):
        ex = rows_examenes.get((pid, sid))
        en = rows_entregas.get((pid, sid))
        consumo = float(ex.consumo_examenes) if ex else 0.0
        entregado = float(en.entregado_bodega) if en else 0.0
        filas.append({
            "section_id": sid,
            "section": (ex or en).section_name if sid else "Sin sección",
            "product_id": pid,
            "product": (ex or en).product_name,
            "consumo_examenes": round(consumo, 4),
            "entregado_bodega": round(entregado, 4),
            "diferencia": round(entregado - consumo, 4),
        })

    return {
        "year": year,
        "month": month,
        "section_id": section_id,
        "rows": filas,
        "total_consumo_examenes": round(sum(f["consumo_examenes"] for f in filas), 4),
        "total_entregado_bodega": round(sum(f["entregado_bodega"] for f in filas), 4),
        "total_diferencia": round(sum(f["diferencia"] for f in filas), 4),
    }


async def reporte_flujo_cruzado_excel(db: AsyncSession, year: int, month: int, section_id: int | None = None) -> Report:
    d = await reporte_flujo_cruzado(db, year, month, section_id)
    mes = date(year, month, 1).strftime("%B %Y")
    filtros = [f"Período: {mes}"]
    if section_id:
        filtros.append(f"Sección ID: {section_id}")
    return Report(
        title=f"Conciliación cruzada {mes}",
        filename=f"flujo_cruzado_{year}_{month:02d}.xlsx",
        filters=filtros,
        sheets=[Sheet(name="Flujo cruzado", columns=[
            Col("Sección", "section", width=22),
            Col("Producto / Reactivo", "product", width=36),
            Col("Consumo exámenes", "consumo_examenes", "qty", width=18, total=True),
            Col("Entregado bodega", "entregado_bodega", "qty", width=18, total=True),
            Col("Diferencia (entregado − consumo)", "diferencia", "qty", width=28, total=True),
        ], rows=d["rows"])],
    )
