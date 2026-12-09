"""Producción del laboratorio y estadística para pedido.

- Importación del Cubo de Enterprise (Excel/CSV): una fila por prueba realizada con Código
  Prueba (CUPS), Cliente (EPS/contrato), Sede, Tarifa y Estado de la muestra. Primero se
  previsualiza; al confirmar se guarda en production_records. Los CUPS o clientes que no se
  reconocen se importan igual y quedan "pendientes de validar" (no se inventa la equivalencia).
- Producción mensual: si el mes tiene producción importada se usa esa; si no, los exámenes
  registrados en RehabLab (procedure_logs). Cada mes indica su fuente.
- Estadística para pedido (hoja PORTAFOLIO): consumo esperado por reactivo = producción × receta.
  Total sugerido = promedio de los 3 últimos meses + 20 % + controles y validaciones del mes.
  Presentaciones = total ÷ rendimiento (products.units_per_presentation, catálogo maestro).
  A pedir = lo que falta después del stock útil y de lo ya pedido en pedidos abiertos.
"""

import math
import uuid
from collections import Counter, defaultdict
from datetime import date

from sqlalchemy import delete, func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.contract import Contract
from app.models.lab import AccountingPeriod, OrderingStatistic, ProductionImport, ProductionRecord
from app.models.procedure import Procedure, ProcedureLog, ProcedureRecipe
from app.models.product import LabSection, MeasurementUnit, Product
from app.models.user import User
from app.schemas.lab import SuggestedOrderIn
from app.schemas.purchase import GenerateResult, SkippedProduct
from app.services import lot_service, period_service, purchase_order_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.utils.dates import hoy_bogota, inicio_dia_sql, mes_local_sql
from app.utils.spreadsheet import fecha, leer_tabla, normalizar, numero, texto

SINONIMOS = {
    "cups": ("codigo prueba", "codigo de la prueba", "cod prueba", "codigo", "cups", "codigo cups", "cod cups",
             "codigo examen", "codigo procedimiento"),
    "test_name": ("prueba", "nombre prueba", "nombre de la prueba", "examen", "nombre examen", "descripcion",
                  "procedimiento", "nombre"),
    "client": ("cliente", "eps", "contrato", "entidad", "aseguradora", "pagador", "empresa", "convenio"),
    "site": ("sede", "sucursal"),
    "price": ("tarifa", "valor", "precio", "valor unitario", "tarifa servicio", "valor servicio"),
    "sample_status": ("estado de la muestra", "estado muestra", "estado"),
    "date": ("fecha", "fecha orden", "fecha de la orden", "fecha atencion", "fecha resultado", "fecha toma",
             "fecha ingreso"),
    "order_number": ("orden", "numero orden", "no orden", "n orden", "numero de orden", "nro orden", "orden no"),
    "quantity": ("cantidad", "cant", "unidades"),
}
CAMPOS_TXT = {
    "cups": "Código Prueba", "test_name": "Prueba", "client": "Cliente", "site": "Sede", "price": "Tarifa",
    "sample_status": "Estado de la muestra", "date": "Fecha", "order_number": "Orden", "quantity": "Cantidad",
}
# Muestras que no se procesaron: no cuentan como producción
ESTADOS_EXCLUIDOS = ("anulad", "cancelad", "rechazad", "no procesad")
# Valores por defecto del pedido; los vigentes están en system_config (Configuración → Parámetros).
# Dra. Pilar (dic. 2026): promedio de 1 año, 20 % autorizado por gerencia, alcanzar 1 mes y 1 semana.
ADICIONAL = 0.20
MESES_BASE = 12
DIAS_COBERTURA = 37


async def parametros_pedido(db: AsyncSession) -> dict:
    """Parámetros del cálculo del pedido leídos de system_config (con los valores por defecto)."""
    from sqlalchemy import text as sql

    cfg = dict((await db.execute(sql(
        "SELECT key, value FROM system_config WHERE key IN "
        "('pedido_meses_base', 'pedido_margen_seguridad', 'pedido_dias_cobertura', 'cups_no_procesados')"))).all())

    def entero(k: str, defecto: int) -> int:
        v = (cfg.get(k) or "").strip()
        return int(v) if v.isdigit() and int(v) > 0 else defecto

    return {
        "meses_base": min(entero("pedido_meses_base", MESES_BASE), 36),
        "margen": entero("pedido_margen_seguridad", round(ADICIONAL * 100)) / 100,
        "dias_cobertura": entero("pedido_dias_cobertura", DIAS_COBERTURA),
        "cups_no_procesados": {c.strip() for c in (cfg.get("cups_no_procesados") or "").split(",") if c.strip()},
    }


def redondear_cajas(x: float) -> int:
    """Presentaciones a pedir: al entero más cercano y 0,5 hacia arriba (Dra. Pilar: 2,4 → 2; 2,5 → 3).
    No usa round() de Python, que lleva el 0,5 al par."""
    return int(math.floor(x + 0.5 + 1e-9)) if x > 0 else 0


def _n(v: float) -> str:
    """Número con formato colombiano y hasta 1 decimal: 1.234,5"""
    t = f"{v:,.1f}".rstrip("0").rstrip(".")
    return t.replace(",", "_").replace(".", ",").replace("_", ".")


def _clave_cups(v) -> str:
    return (texto(v) or "").upper().replace(" ", "").replace(".", "")


def periodo_txt(year: int, month: int) -> str:
    return f"{year}-{month:02d}"


def _mes_anterior(year: int, month: int, n: int) -> tuple[int, int]:
    t = year * 12 + month - 1 - n
    return t // 12, t % 12 + 1


# --- Importación -----------------------------------------------------------------------------------

async def _analizar(db: AsyncSession, content: bytes, filename: str, year: int, month: int) -> dict:
    period_service.validar_mes(year, month)
    mapeo, encabezados, filas = leer_tabla(content, filename, SINONIMOS)
    if "cups" not in mapeo:
        raise BusinessRuleError("El archivo no tiene la columna «Código Prueba» (CUPS)")

    procs = {_clave_cups(c): (pid, sec) for pid, c, sec in (await db.execute(
        select(Procedure.id, Procedure.cups_code, Procedure.section_id))).all()}
    contratos = [(cid, normalizar(n)) for cid, n in (await db.execute(select(Contract.id, Contract.entity_name))).all()]

    def contrato_de(nombre: str | None) -> int | None:
        n = normalizar(nombre)
        if not n:
            return None
        exactos = [cid for cid, cn in contratos if cn == n]
        if exactos:
            return exactos[0]
        parciales = [cid for cid, cn in contratos if cn and (cn in n or n in cn)]
        return parciales[0] if len(parciales) == 1 else None

    registros, excluidos = [], Counter()
    sin_cups, sin_contrato = Counter(), Counter()
    cache_contrato: dict[str, int | None] = {}
    for f in filas:
        cups = _clave_cups(f.get("cups"))
        if not cups:
            excluidos["Fila sin código de prueba"] += 1
            continue
        estado = texto(f.get("sample_status"))
        if estado and any(k in normalizar(estado) for k in ESTADOS_EXCLUIDOS):
            excluidos[f"Muestra {estado.lower()}"] += 1
            continue
        dia = fecha(f.get("date")) if "date" in mapeo else None
        if dia and (dia.year, dia.month) != (year, month):
            excluidos["Fecha fuera del mes importado"] += 1
            continue
        cantidad = numero(f.get("quantity")) if "quantity" in mapeo else 1
        if cantidad is None or cantidad <= 0 or not float(cantidad).is_integer():
            excluidos["Cantidad inválida"] += 1
            continue
        cliente = texto(f.get("client"))
        if cliente not in cache_contrato:
            cache_contrato[cliente] = contrato_de(cliente)
        contrato = cache_contrato[cliente]
        proc = procs.get(cups)
        if proc is None:
            sin_cups[cups] += int(cantidad)
        if cliente and contrato is None:
            sin_contrato[cliente] += int(cantidad)
        registros.append({
            "procedure_id": proc[0] if proc else None, "section_id": proc[1] if proc else None,
            "cups_code": cups[:20], "test_name": (texto(f.get("test_name")) or "")[:300] or None,
            "contract_id": contrato, "contract_name": (cliente or "")[:200] or None,
            "site": (texto(f.get("site")) or "")[:100] or None, "sample_status": (estado or "")[:100] or None,
            "quantity": int(cantidad), "unit_price": numero(f.get("price")),
            "performed_date": dia, "order_number": (texto(f.get("order_number")) or "")[:50] or None,
        })
    return {
        "mapping": [{"field": CAMPOS_TXT[c], "column": encabezados[i]} for c, i in mapeo.items()],
        "missing_columns": [CAMPOS_TXT[c] for c in ("client", "site", "price", "sample_status", "date") if c not in mapeo],
        "records": registros,
        "rows_read": len(filas),
        "excluded": [{"reason": r, "count": n} for r, n in excluidos.most_common()],
        "unmatched_cups": [{"cups_code": c, "quantity": n} for c, n in sin_cups.most_common(100)],
        "unmatched_clients": [{"name": c, "quantity": n} for c, n in sin_contrato.most_common(100)],
    }


async def vista_previa(db: AsyncSession, content: bytes, filename: str, year: int, month: int) -> dict:
    a = await _analizar(db, content, filename, year, month)
    regs = a.pop("records")
    period = (await db.execute(select(AccountingPeriod).where(
        AccountingPeriod.year == year, AccountingPeriod.month == month))).scalar_one_or_none()
    previos = 0
    if period:
        previos = int((await db.execute(select(func.coalesce(func.sum(ProductionImport.total_records), 0))
                                         .where(ProductionImport.period_id == period.id, ProductionImport.voided_at.is_(None)))).scalar_one())
    nombres = dict((await db.execute(select(Procedure.id, Procedure.name))).all())
    contratos = dict((await db.execute(select(Contract.id, Contract.entity_name))).all())
    return {
        **a,
        "period": periodo_txt(year, month),
        "period_label": period_service.nombre_periodo(year, month),
        "period_closed": bool(period and period.status == "cerrado"),
        "existing_records": previos,
        "to_import": len(regs),
        "total_tests": sum(r["quantity"] for r in regs),
        "matched_tests": sum(r["quantity"] for r in regs if r["procedure_id"]),
        "procedures_found": len({r["procedure_id"] for r in regs if r["procedure_id"]}),
        "billed_value": round(sum((r["unit_price"] or 0) * r["quantity"] for r in regs), 2),
        "sample": [
            {**r, "procedure_name": nombres.get(r["procedure_id"]), "contract": contratos.get(r["contract_id"])}
            for r in regs[:20]
        ],
    }


async def importar(
    db: AsyncSession, content: bytes, filename: str, year: int, month: int, user_id: uuid.UUID, replace: bool
) -> dict:
    await period_service.verificar_periodo_abierto(db, date(year, month, 1), "importar producción")
    a = await _analizar(db, content, filename, year, month)
    regs = a["records"]
    if not regs:
        raise BusinessRuleError("El archivo no tiene registros válidos para importar")
    period = await period_service.obtener_o_crear(db, year, month)
    previas = (await db.execute(select(ProductionImport).where(
        ProductionImport.period_id == period.id, ProductionImport.voided_at.is_(None)))).scalars().all()
    if previas and not replace:
        n = sum(p.total_records for p in previas)
        raise ConflictError(
            f"Ya hay producción importada para {period_service.nombre_periodo(year, month)} ({n} registros). "
            "Marque «Reemplazar la producción del mes» para cargarla de nuevo."
        )
    for p in previas:
        await db.delete(p)
    await db.flush()

    sin = sum(1 for r in regs if r["procedure_id"] is None)
    imp = ProductionImport(period_id=period.id, file_name=(filename or "")[:200], total_records=len(regs),
                           unmatched_records=sin, imported_by=user_id,
                           notes=f"{len(a['excluded'])} motivos de exclusión" if a["excluded"] else None)
    db.add(imp)
    await db.flush()
    for i in range(0, len(regs), 2000):
        await db.execute(insert(ProductionRecord), [{**r, "import_id": imp.id} for r in regs[i:i + 2000]])
    tests = sum(r["quantity"] for r in regs)
    excl = sum(e["count"] for e in a["excluded"])
    await registrar_auditoria(
        db, user_id=user_id, action="import", entity_type="production_import", entity_id=imp.id,
        new_values={"archivo": filename, "periodo": periodo_txt(year, month), "registros": len(regs),
                    "pruebas": tests, "sin_cups": sin, "excluidos": excl, "reemplazo": bool(previas)},
        description=(f"{await nombre_usuario(db, user_id)} importó la producción de "
                     f"{period_service.nombre_periodo(year, month)} desde «{filename}»: {len(regs)} registros, "
                     f"{tests} pruebas" + (f", {sin} con CUPS pendiente de validar" if sin else "")
                     + (f", {excl} filas excluidas" if excl else "")
                     + (". Reemplazó la importación anterior." if previas else ".")),
    )
    return {"import_id": imp.id, "records": len(regs), "tests": tests, "unmatched_records": sin,
            "excluded": a["excluded"], "unmatched_cups": a["unmatched_cups"][:30]}


async def listar_importaciones(db: AsyncSession) -> list[dict]:
    rows = (await db.execute(
        select(ProductionImport, AccountingPeriod.year, AccountingPeriod.month, User.full_name)
        .join(AccountingPeriod, AccountingPeriod.id == ProductionImport.period_id)
        .outerjoin(User, User.id == ProductionImport.imported_by)
        .where(ProductionImport.voided_at.is_(None))
        .order_by(ProductionImport.import_date.desc())
    )).all()
    return [{"id": i.id, "period": periodo_txt(y, m), "period_label": period_service.nombre_periodo(y, m),
             "file_name": i.file_name, "total_records": i.total_records, "unmatched_records": i.unmatched_records,
             "imported_by": n, "import_date": i.import_date} for i, y, m, n in rows]


# --- Producción mensual --------------------------------------------------------------------------

async def produccion_mensual(db: AsyncSession, meses: list[tuple[int, int]]) -> tuple[dict, dict]:
    """({(procedure_id, 'AAAA-MM'): pruebas}, {'AAAA-MM': 'importada' | 'registrada' | None})."""
    datos: dict[tuple[int, str], float] = defaultdict(float)
    fuentes: dict[str, str | None] = {periodo_txt(y, m): None for y, m in meses}
    importados = (await db.execute(
        select(AccountingPeriod.year, AccountingPeriod.month, ProductionRecord.procedure_id,
               func.sum(ProductionRecord.quantity))
        .join(ProductionImport, ProductionImport.period_id == AccountingPeriod.id)
        .join(ProductionRecord, ProductionRecord.import_id == ProductionImport.id)
        .where(ProductionImport.voided_at.is_(None))
        .where(func.make_date(AccountingPeriod.year, AccountingPeriod.month, 1).in_([date(y, m, 1) for y, m in meses]))
        .group_by(AccountingPeriod.year, AccountingPeriod.month, ProductionRecord.procedure_id)
    )).all()
    for y, m, pid, q in importados:
        clave = periodo_txt(y, m)
        fuentes[clave] = "importada"
        if pid:
            datos[(pid, clave)] += float(q)

    faltan = [(y, m) for y, m in meses if fuentes[periodo_txt(y, m)] is None]
    if faltan:
        desde = min(date(y, m, 1) for y, m in faltan)
        mes = mes_local_sql(ProcedureLog.performed_at)
        rows = (await db.execute(
            select(func.to_char(mes, "YYYY-MM"), ProcedureLog.procedure_id, func.count())
            .where(ProcedureLog.performed_at >= inicio_dia_sql(desde))
            .group_by(mes, ProcedureLog.procedure_id)
        )).all()
        for clave, pid, n in rows:
            if clave in fuentes and fuentes[clave] in (None, "registrada"):
                fuentes[clave] = "registrada"
                datos[(pid, clave)] += float(n)
    return dict(datos), fuentes


async def resumen(db: AsyncSession, year: int, month: int) -> dict:
    """Producción del mes por sección, por contrato y por prueba."""
    period_service.validar_mes(year, month)
    clave = periodo_txt(year, month)
    datos, fuentes = await produccion_mensual(db, [(year, month)])
    fuente = fuentes[clave]
    secciones = dict((await db.execute(select(LabSection.id, LabSection.name))).all())
    procs = {p.id: p for p in (await db.execute(select(Procedure))).scalars()}
    por_seccion: dict[str, dict] = defaultdict(lambda: {"tests": 0, "value": 0.0})
    por_contrato: dict[str, dict] = defaultdict(lambda: {"tests": 0, "value": 0.0})
    por_proc: dict[str, dict] = {}
    sin_validar = 0

    if fuente == "importada":
        rows = (await db.execute(
            select(ProductionRecord.procedure_id, ProductionRecord.cups_code, ProductionRecord.test_name,
                   ProductionRecord.section_id, ProductionRecord.contract_name, ProductionRecord.contract_id,
                   func.sum(ProductionRecord.quantity), func.sum(ProductionRecord.quantity * func.coalesce(ProductionRecord.unit_price, 0)))
            .join(ProductionImport, ProductionImport.id == ProductionRecord.import_id)
            .join(AccountingPeriod, AccountingPeriod.id == ProductionImport.period_id)
            .where(AccountingPeriod.year == year, AccountingPeriod.month == month, ProductionImport.voided_at.is_(None))
            .group_by(ProductionRecord.procedure_id, ProductionRecord.cups_code, ProductionRecord.test_name,
                      ProductionRecord.section_id, ProductionRecord.contract_name, ProductionRecord.contract_id)
        )).all()
        for pid, cups, nombre, sec, cliente, cid, q, valor in rows:
            q, valor = int(q), float(valor)
            if pid is None:
                sin_validar += q
            sec_n = secciones.get(sec or (procs[pid].section_id if pid else None)) or "Sin sección"
            por_seccion[sec_n]["tests"] += q
            por_seccion[sec_n]["value"] += valor
            c = cliente or "Sin cliente"
            por_contrato[c]["tests"] += q
            por_contrato[c]["value"] += valor
            k = procs[pid].cups_code if pid else cups
            r = por_proc.setdefault(k, {"cups_code": k, "name": procs[pid].name if pid else (nombre or "—"),
                                        "validated": pid is not None, "tests": 0, "value": 0.0})
            r["tests"] += q
            r["value"] += valor
    elif fuente == "registrada":
        mes = mes_local_sql(ProcedureLog.performed_at)
        rows = (await db.execute(
            select(ProcedureLog.procedure_id, Contract.entity_name, func.count(), func.coalesce(func.sum(ProcedureLog.agreed_rate), 0))
            .outerjoin(Contract, Contract.id == ProcedureLog.contract_id)
            .where(func.to_char(mes, "YYYY-MM") == clave)
            .group_by(ProcedureLog.procedure_id, Contract.entity_name)
        )).all()
        for pid, cliente, q, valor in rows:
            q, valor = int(q), float(valor)
            p = procs[pid]
            sec_n = secciones.get(p.section_id) or "Sin sección"
            por_seccion[sec_n]["tests"] += q
            por_seccion[sec_n]["value"] += valor
            por_contrato[cliente or "Particular"]["tests"] += q
            por_contrato[cliente or "Particular"]["value"] += valor
            r = por_proc.setdefault(p.cups_code, {"cups_code": p.cups_code, "name": p.name, "validated": True, "tests": 0, "value": 0.0})
            r["tests"] += q
            r["value"] += valor

    def lista(d: dict, campo: str) -> list[dict]:
        return sorted(({campo: k, "tests": v["tests"], "value": round(v["value"], 2)} for k, v in d.items()),
                      key=lambda x: -x["tests"])

    total = sum(v["tests"] for v in por_seccion.values())
    return {
        "period": clave, "label": period_service.nombre_periodo(year, month).capitalize(), "source": fuente,
        "total_tests": total, "billed_value": round(sum(v["value"] for v in por_seccion.values()), 2),
        "unvalidated_tests": sin_validar,
        "by_section": lista(por_seccion, "section"),
        "by_contract": lista(por_contrato, "contract"),
        "by_procedure": sorted(por_proc.values(), key=lambda x: -x["tests"])[:100],
        "note": {
            "importada": "Producción importada del Cubo de Enterprise.",
            "registrada": "No hay producción importada para este mes: se muestran los exámenes registrados en RehabLab.",
            None: "No hay producción importada ni exámenes registrados en este mes.",
        }[fuente],
    }


async def tendencia(db: AsyncSession, meses: int = 6) -> list[dict]:
    hoy = hoy_bogota()
    lista = [_mes_anterior(hoy.year, hoy.month, i) for i in range(meses - 1, -1, -1)]
    datos, fuentes = await produccion_mensual(db, lista)
    out = []
    for y, m in lista:
        c = periodo_txt(y, m)
        out.append({"period": c, "label": period_service.MESES[m - 1][:3].capitalize() + f" {y}",
                    "tests": int(sum(q for (pid, k), q in datos.items() if k == c)), "source": fuentes[c]})
    return out


# --- Estadística para pedido -----------------------------------------------------------------------

def _parse_periodo(periodo: str) -> tuple[int, int]:
    try:
        y, m = periodo.split("-")
        y, m = int(y), int(m)
    except ValueError as exc:
        raise BusinessRuleError("Período inválido; use AAAA-MM") from exc
    period_service.validar_mes(y, m)
    return y, m


async def calcular_estadistica(db: AsyncSession, periodo: str, user_id: uuid.UUID) -> dict:
    """Estadística para el pedido del mes `periodo`, por reactivo (parámetros en system_config):
    consumo = producción × receta de los meses base; promedio de los meses con datos; + margen de
    seguridad; + controles del reactivo (una sola vez aunque sirva a varios exámenes); todo por los días
    de cobertura (37 = 1 mes y 1 semana). A pedir = total − stock útil − lo que tienen los bacteriólogos
    (Kardex: incluye las pruebas cargadas en el equipo) − lo ya pedido, redondeado al más cercano."""
    from app.services import kardex_service

    y, m = _parse_periodo(periodo)
    par = await parametros_pedido(db)
    base = [_mes_anterior(y, m, i) for i in range(par["meses_base"], 0, -1)]  # del más antiguo al más reciente
    claves = [periodo_txt(a, b) for a, b in base]
    datos, fuentes = await produccion_mensual(db, base)
    factor = par["dias_cobertura"] / 30

    recetas = (await db.execute(
        select(ProcedureRecipe.product_id, ProcedureRecipe.procedure_id, ProcedureRecipe.quantity_per_test)
        .join(Procedure, Procedure.id == ProcedureRecipe.procedure_id)
        .where(ProcedureRecipe.is_required.is_(True), Procedure.is_active.is_(True),
               Procedure.processed_in_lab.is_(True), Procedure.cups_code.not_in(sorted(par["cups_no_procesados"]) or [""]))
    )).all()
    por_producto: dict[int, list[tuple[int, float]]] = defaultdict(list)
    for pid, proc, qty in recetas:
        por_producto[pid].append((proc, float(qty)))
    productos = {p.id: p for p in (await db.execute(
        select(Product).where(Product.id.in_(list(por_producto)), Product.is_active.is_(True)))).scalars()}
    secciones = dict((await db.execute(select(LabSection.id, LabSection.name))).all())

    hoy = hoy_bogota()
    exist = lot_service.existencias_por_producto(hoy)
    util = dict((await db.execute(select(exist.c.product_id, exist.c.useful))).all())
    pendiente = await purchase_order_service.pendiente_en_pedidos(db, list(productos))
    en_poder = await kardex_service.saldos_en_poder(db, list(productos))
    notas_previas = dict((await db.execute(
        select(OrderingStatistic.product_id, OrderingStatistic.order_notes)
        .where(OrderingStatistic.calculated_for_period == periodo, OrderingStatistic.order_notes.is_not(None))
    )).all())

    await db.execute(delete(OrderingStatistic).where(OrderingStatistic.calculated_for_period == periodo))
    meses_con_dato = [c for c in claves if fuentes[c]]
    filas = 0
    pendientes = 0
    for pid, product in productos.items():
        consumo = {c: round(sum(datos.get((proc, c), 0) * q for proc, q in por_producto[pid]), 4) for c in claves}
        avg3 = sum(consumo[c] for c in meses_con_dato) / len(meses_con_dato) if meses_con_dato else None
        controles = float(product.monthly_controls or 0)
        rendimiento = float(product.units_per_presentation or 0)
        estado, notas = "calculado", []
        total = sugerido = a_pedir = adicional = None
        u, pend = float(util.get(pid) or 0), float(pendiente.get(pid) or 0)
        poder = float(en_poder.get(pid) or 0)
        if avg3 is None:
            estado = "pendiente_validar"
            notas.append(f"Pendiente de validar: no hay producción en los últimos {par['meses_base']} meses")
        elif rendimiento <= 0:
            estado = "pendiente_validar"
            notas.append("Pendiente de validar: falta el rendimiento por presentación en el catálogo")
        else:
            adicional = avg3 * par["margen"]
            total = (avg3 + adicional + controles) * factor
            sugerido = redondear_cajas(total / rendimiento) if total > 0 else 0
            falta = total - u - poder - pend
            a_pedir = redondear_cajas(falta / rendimiento) if falta > 0 else 0
            if total == 0:
                notas.append(f"Sin consumo en los últimos {par['meses_base']} meses")
            elif a_pedir == 0:
                notas.append(f"No se solicita porque hay {_n(u / rendimiento)} presentaciones útiles en stock"
                             + (f", {_n(poder / rendimiento)} en poder de los bacteriólogos" if poder else "")
                             + (f" y {_n(pend / rendimiento)} ya pedidas" if pend else ""))
            elif poder:
                notas.append(f"Se descuentan {_n(poder / rendimiento)} presentaciones que tienen los bacteriólogos (Kardex)")
        if estado != "calculado":
            pendientes += 1
        if pid in notas_previas:
            notas.append(notas_previas[pid])
        db.add(OrderingStatistic(
            product_id=pid, section_name=secciones.get(product.section_id), months_data=consumo,
            sum_last_5_months=round(sum(consumo.values()), 4), avg_last_3_months=avg3,
            additional_20_percent=adicional, controls_validations=controles, total_suggested=total,
            yield_per_presentation=rendimiento or None, suggested_order_quantity=sugerido,
            useful_stock=u, pending_in_orders=pend, to_order=a_pedir, status=estado,
            order_notes=". ".join(dict.fromkeys(notas)) or None, calculated_by=user_id, calculated_for_period=periodo,
        ))
        filas += 1
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="calculate", entity_type="ordering_statistic", entity_id=None,
        new_values={"periodo": periodo, "productos": filas, "pendientes_validar": pendientes,
                    "meses_base": par["meses_base"], "margen": par["margen"], "dias_cobertura": par["dias_cobertura"],
                    "fuentes": {c: fuentes[c] for c in claves}},
        description=(f"{await nombre_usuario(db, user_id)} calculó la estadística para pedido de "
                     f"{period_service.nombre_periodo(y, m)}: {filas} reactivos"
                     + (f", {pendientes} pendientes de validar" if pendientes else "") + "."),
    )
    return await obtener_estadistica(db, periodo)


async def obtener_estadistica(db: AsyncSession, periodo: str) -> dict:
    y, m = _parse_periodo(periodo)
    par = await parametros_pedido(db)
    base = [_mes_anterior(y, m, i) for i in range(par["meses_base"], 0, -1)]
    claves = [periodo_txt(a, b) for a, b in base]
    _, fuentes = await produccion_mensual(db, base)
    rows = (await db.execute(
        select(OrderingStatistic, Product.name, Product.internal_code, Product.presentation,
               MeasurementUnit.abbreviation, User.full_name)
        .join(Product, Product.id == OrderingStatistic.product_id)
        .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
        .outerjoin(User, User.id == OrderingStatistic.calculated_by)
        .where(OrderingStatistic.calculated_for_period == periodo)
        .order_by(OrderingStatistic.section_name, Product.name)
    )).all()
    cups = defaultdict(list)
    for pid, c in (await db.execute(
        select(ProcedureRecipe.product_id, Procedure.cups_code).join(Procedure, Procedure.id == ProcedureRecipe.procedure_id)
        .where(ProcedureRecipe.is_required.is_(True))
    )).all():
        cups[pid].append(c)

    def f(v):
        return None if v is None else float(v)

    data = [{
        "product_id": s.product_id, "product_name": name, "internal_code": code, "presentation": pres, "unit": unit,
        "cups_codes": sorted(set(cups.get(s.product_id, []))), "section": s.section_name,
        "months": [{"period": c, "value": float(s.months_data.get(c, 0))} for c in claves],
        "sum_last_5_months": f(s.sum_last_5_months), "avg_last_3_months": f(s.avg_last_3_months),
        "additional_20_percent": f(s.additional_20_percent), "controls_validations": f(s.controls_validations),
        "total_suggested": f(s.total_suggested), "yield_per_presentation": f(s.yield_per_presentation),
        "suggested_order_quantity": f(s.suggested_order_quantity), "useful_stock": f(s.useful_stock),
        "pending_in_orders": f(s.pending_in_orders), "to_order": f(s.to_order), "status": s.status,
        "order_notes": s.order_notes,
    } for s, name, code, pres, unit, _ in rows]
    return {
        "period": periodo, "label": period_service.nombre_periodo(y, m).capitalize(),
        "months": [{"period": c, "label": period_service.MESES[int(c[5:]) - 1][:3].capitalize() + " " + c[:4],
                    "source": fuentes[c]} for c in claves],
        "calculated_at": rows[0][0].calculated_at if rows else None,
        "calculated_by": rows[0][5] if rows else None,
        "parameters": {"base_months": par["meses_base"], "safety_percent": round(par["margen"] * 100),
                       "coverage_days": par["dias_cobertura"]},
        "rows": data,
    }


async def generar_pedido(db: AsyncSession, data: SuggestedOrderIn, user_id: uuid.UUID) -> GenerateResult:
    """Crea borradores (uno por proveedor) con las presentaciones confirmadas en la estadística."""
    ids = [l.product_id for l in data.lines]
    if len(ids) != len(set(ids)):
        raise BusinessRuleError("Hay productos repetidos")
    productos = {p.id: p for p in (await db.execute(select(Product).where(Product.id.in_(ids)))).scalars()}
    stats = {s.product_id: s for s in (await db.execute(select(OrderingStatistic).where(
        OrderingStatistic.calculated_for_period == data.period, OrderingStatistic.product_id.in_(ids)))).scalars()}
    demanda, omitidos = [], []
    for line in data.lines:
        p = productos.get(line.product_id)
        if p is None:
            raise NotFoundError("Producto no encontrado")
        if line.product_id in stats and line.notes is not None:
            stats[line.product_id].order_notes = line.notes.strip() or None
        if line.presentations <= 0:
            continue
        rendimiento = float(p.units_per_presentation or 0)
        if rendimiento <= 0:
            omitidos.append(SkippedProduct(product_id=p.id, product_name=p.name,
                                           reason="Pendiente de validar: sin rendimiento por presentación"))
            continue
        demanda.append((p, round(line.presentations * rendimiento, 4)))
    if not demanda:
        raise BusinessRuleError("No hay cantidades a pedir: todas las líneas están en 0")
    y, m = _parse_periodo(data.period)
    return await purchase_order_service.crear_borradores(
        db, demanda, omitidos, user_id,
        f"Generado desde la estadística para pedido de {period_service.nombre_periodo(y, m)} "
        "(promedio de los meses base + margen + controles, por los días de cobertura, ÷ rendimiento).",
    )
