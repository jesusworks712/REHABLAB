"""
Importación de los informes de estadística de Enterprise (migración 009).

Un archivo puede traer varias hojas y varios meses (el libro de Elizabeth trae agosto partido
en once hojas, una por área). Las hojas del MISMO mes se suman en una sola importación por
mes; cada mes queda como un `ProductionImport` con `source='enterprise'` y sus
`ProductionRecord` (uno por CUPS y área). Desde ahí lo usan, sin cambios, el resumen de
producción, la estadística para pedido (PORTAFOLIO), el pedido sugerido y la conciliación.

- Área del informe -> sección con ese `enterprise_name`; si no existe, se crea.
- CUPS desconocido -> procedimiento nuevo con `needs_review = TRUE`.
- Procedimiento sin sección -> toma la del área (solo formato "Por área").
- En el formato "Por laboratorio" no hay áreas: la sección es la del procedimiento.
- Mes con producción ya importada -> 409 salvo `replace=True`. Mes cerrado -> error.
"""

from __future__ import annotations

import math
import uuid
from collections import Counter, defaultdict
from datetime import date

from sqlalchemy import func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.lab import AccountingPeriod, ProductionImport, ProductionRecord
from app.models.procedure import Procedure, ProcedureRecipe
from app.models.product import LabSection, MeasurementUnit, Product
from app.models.user import User
from app.services import lot_service, period_service, production_service, purchase_order_service, recipe_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.utils.dates import ahora_utc, hoy_bogota
from app.utils.excel import Col, Report, Sheet
from app.utils.enterprise_parser import (
    FORMATO_TXT, POR_AREA, EnterpriseFormatError, HojaEnterprise, leer_libro,
)


def _clave(v: str | None) -> str:
    return " ".join((v or "").upper().split())


def _nombre_seccion(area: str) -> str:
    """'mic MYCOBACTERIAS' -> 'Mycobacterias'; 'PBA ESP PRUEBAS ESPECIALES' -> igual en tipo título.
    Si hay un código corto en minúscula al inicio, se quita; si no, se deja el texto completo."""
    partes = area.split()
    if len(partes) > 1 and partes[0].islower():
        partes = partes[1:]
    return " ".join(partes).title()[:100]


def _leer(content: bytes, filename: str, periodo_plano: tuple[int, int] | None):
    try:
        return leer_libro(content, filename, periodo_plano)
    except EnterpriseFormatError as exc:
        raise BusinessRuleError(f"No se pudo leer el informe de Enterprise: {exc}") from exc


async def _analizar(db: AsyncSession, content: bytes, filename: str,
                    periodo_plano: tuple[int, int] | None = None) -> dict:
    hojas, otras, ignoradas = _leer(content, filename, periodo_plano)

    secciones = {_clave(n): sid for sid, n in (await db.execute(
        select(LabSection.id, LabSection.enterprise_name).where(LabSection.enterprise_name.is_not(None)))).all()}
    procs = {_clave(c): (pid, sec) for pid, c, sec in (await db.execute(
        select(Procedure.id, Procedure.cups_code, Procedure.section_id))).all()}

    por_mes: dict[tuple[int, int], list[HojaEnterprise]] = defaultdict(list)
    for h in hojas:
        por_mes[h.periodo].append(h)

    meses = []
    for (y, m), hs in sorted(por_mes.items()):
        filas: dict[tuple[str, str | None], dict] = {}
        apariciones: Counter = Counter()
        for h in hs:
            for f in h.filas:
                clave = (f.cups, _clave(f.area) or None)
                apariciones[clave] += 1
                if clave in filas:
                    r = filas[clave]
                    r["tests"] += f.pruebas
                    if h.con_ordenes_precio:
                        r["orders"] = (r["orders"] or 0) + f.ordenes
                        r["patient_price"] = (r["patient_price"] or 0) + f.precio_paciente
                else:
                    # En la hoja plana órdenes y precio no se informan: quedan vacíos, no en cero
                    filas[clave] = {"cups": f.cups, "name": f.nombre, "area": f.area, "tests": f.pruebas,
                                    "orders": f.ordenes if h.con_ordenes_precio else None,
                                    "patient_price": f.precio_paciente if h.con_ordenes_precio else None}
        avisos = [aviso for h in hs for aviso in (f"Hoja «{h.hoja}»: {a}" for a in h.avisos)]
        repetidos = [c for c, n in apariciones.items() if n > 1]
        if repetidos:
            avisos.append(
                f"{len(repetidos)} exámenes aparecen en más de una hoja del mismo mes y se sumaron "
                f"(p. ej. {', '.join(c for c, _ in repetidos[:5])}). Revise que las hojas no se repitan."
            )
        incompletas = [h for h in hs if not h.mes_completo]
        for h in incompletas:
            avisos.append(f"La hoja «{h.hoja}» cubre solo del {h.fecha_inicio:%d/%m} al {h.fecha_fin:%d/%m}: "
                          "el mes queda incompleto.")

        nuevas_areas = sorted({r["area"] for r in filas.values() if r["area"] and _clave(r["area"]) not in secciones})
        nuevos_cups = {}
        for r in filas.values():
            if _clave(r["cups"]) not in procs:
                nuevos_cups.setdefault(r["cups"], r["name"])
        meses.append({
            "year": y, "month": m, "rows": list(filas.values()), "sheets": hs,
            "new_areas": nuevas_areas,
            "new_cups": [{"cups": c, "name": n} for c, n in sorted(nuevos_cups.items())],
            "warnings": avisos,
            "mismatches": [f"Hoja «{h.hoja}»: {d}" for h in hs for d in h.descuadres],
            "verified_totals": sum(h.totales_verificados for h in hs),
        })
    return {"months": meses, "other_sheets": otras, "ignored_sheets": ignoradas}


async def _estado_meses(db: AsyncSession, meses: list[dict]) -> dict[tuple[int, int], tuple[AccountingPeriod | None, int]]:
    """{(año, mes): (período o None, registros ya importados)}."""
    out = {}
    for mes in meses:
        y, m = mes["year"], mes["month"]
        period = (await db.execute(select(AccountingPeriod).where(
            AccountingPeriod.year == y, AccountingPeriod.month == m))).scalar_one_or_none()
        previos = 0
        if period:
            previos = int((await db.execute(select(func.coalesce(func.sum(ProductionImport.total_records), 0))
                                             .where(ProductionImport.period_id == period.id,
                                                    ProductionImport.voided_at.is_(None)))).scalar_one())
        out[(y, m)] = (period, previos)
    return out


def _hoja_txt(h: HojaEnterprise) -> dict:
    return {
        "sheet": h.hoja, "format": h.formato, "format_label": FORMATO_TXT[h.formato],
        "start_date": h.fecha_inicio, "end_date": h.fecha_fin, "full_month": h.mes_completo,
        "enterprise_user": h.usuario, "areas": len({f.area for f in h.filas if f.area}),
        "exams": len({f.cups for f in h.filas}), "tests": h.pruebas,
        "orders": h.ordenes if h.con_ordenes_precio else None,
        "patient_price": round(h.precio_paciente, 2) if h.con_ordenes_precio else None,
        "verified_totals": h.totales_verificados, "mismatches": h.descuadres,
    }


def _suma(rows: list[dict], campo: str) -> float | None:
    """Suma que respeta el "no informado" de la hoja plana (None si ninguna fila lo trae)."""
    valores = [r[campo] for r in rows if r[campo] is not None]
    return sum(valores) if valores else None


def _resumen_mes(mes: dict) -> dict:
    rows = mes["rows"]
    precio = _suma(rows, "patient_price")
    return {
        "period": f"{mes['year']}-{mes['month']:02d}",
        "period_label": period_service.nombre_periodo(mes["year"], mes["month"]),
        "sheets": [_hoja_txt(h) for h in mes["sheets"]],
        "areas": len({_clave(r["area"]) for r in rows if r["area"]}),
        "exams": len({r["cups"] for r in rows}),
        "tests": sum(r["tests"] for r in rows),
        "orders": _suma(rows, "orders"),
        "patient_price": round(precio, 2) if precio is not None else None,
        "new_areas": mes["new_areas"],
        "new_cups": mes["new_cups"],
        "warnings": mes["warnings"],
        "mismatches": mes["mismatches"],
        "verified_totals": mes["verified_totals"],
    }


async def vista_previa(db: AsyncSession, content: bytes, filename: str,
                       periodo_plano: tuple[int, int] | None = None) -> dict:
    a = await _analizar(db, content, filename, periodo_plano)
    estado = await _estado_meses(db, a["months"])
    meses = []
    for mes in a["months"]:
        period, previos = estado[(mes["year"], mes["month"])]
        meses.append({
            **_resumen_mes(mes),
            "period_closed": bool(period and period.status == "cerrado"),
            "existing_records": previos,
            "top_exams": sorted(
                ({"cups": r["cups"], "name": r["name"], "area": r["area"], "tests": r["tests"]} for r in mes["rows"]),
                key=lambda r: -r["tests"])[:15],
        })
    return {"file_name": filename, "months": meses, "other_sheets": a["other_sheets"],
            "ignored_sheets": a["ignored_sheets"]}


async def _seccion_para(db: AsyncSession, area: str, secciones: dict[str, int]) -> int:
    """Sección enlazada al área de Enterprise; la crea si no existe."""
    clave = _clave(area)
    if clave in secciones:
        return secciones[clave]
    nombre = _nombre_seccion(area)
    existente = (await db.execute(select(LabSection).where(
        func.lower(LabSection.name) == nombre.lower(), LabSection.enterprise_name.is_(None)))).scalar_one_or_none()
    if existente:
        existente.enterprise_name = area[:200]
        sec = existente
    else:
        if (await db.execute(select(LabSection.id).where(func.lower(LabSection.name) == nombre.lower()))).first():
            nombre = area[:100]  # ya hay una sección con ese nombre enlazada a otra área
        sec = LabSection(name=nombre, enterprise_name=area[:200], is_active=True)
        db.add(sec)
    await db.flush()
    secciones[clave] = sec.id
    return sec.id


async def importar(db: AsyncSession, content: bytes, filename: str, user_id: uuid.UUID, replace: bool,
                   periodo_plano: tuple[int, int] | None = None, accept_mismatch: bool = False) -> dict:
    a = await _analizar(db, content, filename, periodo_plano)
    meses = a["months"]
    descuadres = [d for mes in meses for d in mes["mismatches"]]
    if descuadres and not accept_mismatch:
        raise BusinessRuleError(
            f"La suma de los exámenes no cuadra con el «Total pruebas grupo» del informe en {len(descuadres)} "
            f"área{'s' if len(descuadres) != 1 else ''} ({descuadres[0]}). Revise el archivo o confirme que "
            "desea importarlo así."
        )
    for mes in meses:
        await period_service.verificar_periodo_abierto(
            db, date(mes["year"], mes["month"], 1), "importar producción de Enterprise")
    estado = await _estado_meses(db, meses)
    con_datos = [(mes, previos) for mes in meses if (previos := estado[(mes["year"], mes["month"])][1])]
    if con_datos and not replace:
        lista = ", ".join(f"{period_service.nombre_periodo(m['year'], m['month'])} ({n} registros)" for m, n in con_datos)
        raise ConflictError(
            f"Ya hay producción importada para {lista}. Marque «Reemplazar la producción del mes» para cargarla de nuevo."
        )

    secciones = {_clave(n): sid for sid, n in (await db.execute(
        select(LabSection.id, LabSection.enterprise_name).where(LabSection.enterprise_name.is_not(None)))).all()}
    procs = {_clave(p.cups_code): p for p in (await db.execute(select(Procedure))).scalars().all()}
    autor = await nombre_usuario(db, user_id)
    # Áreas que se remiten a otro laboratorio y CUPS marcados como no procesados (migración 016)
    secciones_remitidas = set((await db.execute(select(LabSection.id).where(
        LabSection.processed_in_lab.is_(False)))).scalars().all())
    cups_remitidos = (await production_service.parametros_pedido(db))["cups_no_procesados"]
    creados_cups: list[str] = []
    creadas_areas: list[str] = []
    resultado = []

    for mes in meses:
        y, m = mes["year"], mes["month"]
        period = await period_service.obtener_o_crear(db, y, m)
        previas = (await db.execute(select(ProductionImport).where(
            ProductionImport.period_id == period.id, ProductionImport.voided_at.is_(None)))).scalars().all()

        registros = []
        for r in mes["rows"]:
            sec_area = None
            if r["area"]:
                antes = len(secciones)
                sec_area = await _seccion_para(db, r["area"], secciones)
                if len(secciones) > antes:
                    creadas_areas.append(r["area"])
            proc = procs.get(_clave(r["cups"]))
            if proc is None:
                proc = Procedure(cups_code=r["cups"][:20], name=r["name"][:300], section_id=sec_area,
                                 is_active=True, needs_review=True,
                                 processed_in_lab=(sec_area not in secciones_remitidas
                                                   and r["cups"][:20] not in cups_remitidos))
                db.add(proc)
                await db.flush()
                procs[_clave(r["cups"])] = proc
                creados_cups.append(r["cups"])
            elif proc.section_id is None and sec_area is not None:
                proc.section_id = sec_area
            registros.append({
                "procedure_id": proc.id, "section_id": sec_area or proc.section_id,
                "cups_code": r["cups"][:20], "test_name": r["name"][:300], "quantity": r["tests"],
                "orders": r["orders"],
                "patient_price": round(r["patient_price"], 2) if r["patient_price"] is not None else None,
            })

        hs = mes["sheets"]
        formatos = {h.formato for h in hs}
        resumen = _resumen_mes(mes)
        imp = ProductionImport(
            period_id=period.id, file_name=(filename or "")[:200], total_records=len(registros),
            unmatched_records=0, imported_by=user_id, source="enterprise",
            enterprise_format=POR_AREA if POR_AREA in formatos else hs[0].formato,
            enterprise_user=next((h.usuario for h in hs if h.usuario), None),
            start_date=min(h.fecha_inicio for h in hs), end_date=max(h.fecha_fin for h in hs),
            total_tests=resumen["tests"], total_orders=resumen["orders"],
            total_patient_price=resumen["patient_price"],
            sheets=[{**_hoja_txt(h), "start_date": h.fecha_inicio.isoformat(), "end_date": h.fecha_fin.isoformat()}
                    for h in hs],
            notes="; ".join(mes["mismatches"] + mes["warnings"])[:2000] or None,
        )
        db.add(imp)
        await db.flush()
        # Reemplazar no borra: la importación anterior queda anulada en el historial
        for p in previas:
            p.voided_at, p.voided_by = ahora_utc(), user_id
            p.void_reason = f"Reemplazada por la importación #{imp.id} («{(filename or '')[:120]}»)"
        for i in range(0, len(registros), 2000):
            await db.execute(insert(ProductionRecord), [{**r, "import_id": imp.id} for r in registros[i:i + 2000]])

        etiqueta = period_service.nombre_periodo(y, m)
        nuevos_mes = [c["cups"] for c in mes["new_cups"]]
        await registrar_auditoria(
            db, user_id=user_id, action="import", entity_type="production_import", entity_id=imp.id,
            new_values={"archivo": filename, "origen": "enterprise", "periodo": f"{y}-{m:02d}",
                        "hojas": [h.hoja for h in hs], "examenes": resumen["exams"], "pruebas": resumen["tests"],
                        "ordenes": resumen["orders"], "cups_nuevos": nuevos_mes, "reemplazo": bool(previas),
                        "descuadres_aceptados": mes["mismatches"] or None,
                        "hojas_ignoradas": [i["sheet"] for i in a["ignored_sheets"]] or None},
            description=(f"{autor} importó la estadística de Enterprise de {etiqueta} desde «{filename}» "
                         f"({len(hs)} hoja{'s' if len(hs) != 1 else ''}): {resumen['exams']} exámenes, "
                         f"{resumen['tests']} pruebas"
                         + (f", {len(nuevos_mes)} CUPS nuevos por revisar" if nuevos_mes else "")
                         + (". Reemplazó la importación anterior." if previas else ".")),
        )
        resultado.append({"import_id": imp.id, "period": f"{y}-{m:02d}", "period_label": etiqueta,
                          "exams": resumen["exams"], "tests": resumen["tests"], "orders": resumen["orders"],
                          "replaced": bool(previas), "warnings": mes["mismatches"] + mes["warnings"]})

    return {
        "months": resultado,
        "sheets_processed": sum(len(m["sheets"]) for m in meses),
        "other_sheets": a["other_sheets"],
        "ignored_sheets": a["ignored_sheets"],
        "new_procedures": sorted(set(creados_cups)),
        "new_sections": sorted(set(creadas_areas)),
        "tests": sum(r["tests"] for r in resultado),
    }


# =================================================================================================
# Fases 2 a 4: historial, anulación, catálogo CUPS, PORTAFOLIO y plan de compras por examen
# =================================================================================================

def _f(v) -> float | None:
    return None if v is None else float(v)


async def listar_importaciones(db: AsyncSession, year: int | None = None, month: int | None = None,
                               status: str | None = None) -> list[dict]:
    """Importaciones de Enterprise (las del archivo genérico del Cubo no salen aquí)."""
    anulo = aliased(User)
    q = (select(ProductionImport, AccountingPeriod.year, AccountingPeriod.month, User.full_name, anulo.full_name)
         .join(AccountingPeriod, AccountingPeriod.id == ProductionImport.period_id)
         .outerjoin(User, User.id == ProductionImport.imported_by)
         .outerjoin(anulo, anulo.id == ProductionImport.voided_by)
         .where(ProductionImport.source == "enterprise")
         .order_by(AccountingPeriod.year.desc(), AccountingPeriod.month.desc(), ProductionImport.import_date.desc()))
    if year:
        q = q.where(AccountingPeriod.year == year)
    if month:
        q = q.where(AccountingPeriod.month == month)
    if status == "procesado":
        q = q.where(ProductionImport.voided_at.is_(None))
    elif status == "anulado":
        q = q.where(ProductionImport.voided_at.is_not(None))
    return [_import_txt(i, y, m, quien, anulador) for i, y, m, quien, anulador in (await db.execute(q)).all()]


def _import_txt(i: ProductionImport, y: int, m: int, quien: str | None, anulador: str | None) -> dict:
    return {
        "id": i.id, "period": f"{y}-{m:02d}", "period_label": period_service.nombre_periodo(y, m),
        "file_name": i.file_name, "format": i.enterprise_format,
        "format_label": FORMATO_TXT.get(i.enterprise_format or "", "—"),
        "start_date": i.start_date, "end_date": i.end_date, "enterprise_user": i.enterprise_user,
        "exams": i.total_records, "tests": i.total_tests or 0, "orders": i.total_orders,
        "patient_price": _f(i.total_patient_price), "sheets": i.sheets or [],
        "imported_by": quien, "import_date": i.import_date, "notes": i.notes,
        "status": "anulado" if i.voided_at else "procesado",
        "voided_at": i.voided_at, "voided_by": anulador, "void_reason": i.void_reason,
    }


async def _get_import(db: AsyncSession, import_id: int) -> tuple[ProductionImport, int, int]:
    row = (await db.execute(
        select(ProductionImport, AccountingPeriod.year, AccountingPeriod.month)
        .join(AccountingPeriod, AccountingPeriod.id == ProductionImport.period_id)
        .where(ProductionImport.id == import_id, ProductionImport.source == "enterprise")
    )).first()
    if row is None:
        raise NotFoundError("Importación de Enterprise no encontrada")
    return row[0], row[1], row[2]


async def detalle_importacion(db: AsyncSession, import_id: int) -> dict:
    imp, y, m = await _get_import(db, import_id)
    nombres = dict((await db.execute(select(User.id, User.full_name).where(
        User.id.in_([u for u in (imp.imported_by, imp.voided_by) if u])))).all())
    secciones = dict((await db.execute(select(LabSection.id, LabSection.name))).all())
    revisar = {pid for (pid,) in (await db.execute(select(Procedure.id).where(Procedure.needs_review.is_(True)))).all()}
    regs = (await db.execute(select(ProductionRecord).where(ProductionRecord.import_id == imp.id)
                             .order_by(ProductionRecord.quantity.desc()))).scalars().all()
    return {
        **_import_txt(imp, y, m, nombres.get(imp.imported_by), nombres.get(imp.voided_by)),
        "records": [{
            "id": r.id, "procedure_id": r.procedure_id, "cups": r.cups_code, "name": r.test_name,
            "section": secciones.get(r.section_id), "tests": r.quantity, "orders": r.orders or 0,
            "patient_price": _f(r.patient_price) or 0, "needs_review": r.procedure_id in revisar,
        } for r in regs],
    }


async def anular_importacion(db: AsyncSession, import_id: int, reason: str, user_id: uuid.UUID) -> dict:
    imp, y, m = await _get_import(db, import_id)
    if imp.voided_at is not None:
        raise BusinessRuleError("La importación ya está anulada")
    await period_service.verificar_periodo_abierto(db, date(y, m, 1), "anular la importación de Enterprise")
    motivo = reason.strip()
    imp.voided_at, imp.voided_by, imp.void_reason = ahora_utc(), user_id, motivo
    etiqueta = period_service.nombre_periodo(y, m)
    await registrar_auditoria(
        db, user_id=user_id, action="void", entity_type="production_import", entity_id=imp.id,
        old_values={"estado": "procesado"},
        new_values={"estado": "anulado", "motivo": motivo, "periodo": f"{y}-{m:02d}", "pruebas": imp.total_tests},
        description=(f"{await nombre_usuario(db, user_id)} anuló la importación de Enterprise de {etiqueta} "
                     f"(«{imp.file_name}», {imp.total_tests or 0} pruebas). Motivo: {motivo}"),
    )
    await db.flush()
    return await detalle_importacion(db, import_id)


# --- Áreas y catálogo CUPS --------------------------------------------------------------------------

async def listar_areas(db: AsyncSession) -> list[dict]:
    conteo = dict((await db.execute(select(Procedure.section_id, func.count()).group_by(Procedure.section_id))).all())
    rows = (await db.execute(select(LabSection).where(LabSection.enterprise_name.is_not(None))
                             .order_by(LabSection.name))).scalars().all()
    return [{"id": s.id, "name": s.name, "code": s.code, "enterprise_name": s.enterprise_name,
             "is_active": s.is_active, "procedures": conteo.get(s.id, 0)} for s in rows]


async def listar_cups(db: AsyncSession, q: str | None = None, section_id: int | None = None,
                      needs_review: bool | None = None) -> list[dict]:
    consulta = (select(Procedure, LabSection.name).outerjoin(LabSection, LabSection.id == Procedure.section_id)
                .where(Procedure.is_active.is_(True)).order_by(Procedure.cups_code))
    if q:
        patron = f"%{q.strip()}%"
        consulta = consulta.where(Procedure.cups_code.ilike(patron) | Procedure.name.ilike(patron))
    if section_id:
        consulta = consulta.where(Procedure.section_id == section_id)
    if needs_review is not None:
        consulta = consulta.where(Procedure.needs_review.is_(needs_review))
    con_receta = {pid for (pid,) in (await db.execute(
        select(ProcedureRecipe.procedure_id).where(ProcedureRecipe.is_required.is_(True)).distinct())).all()}
    return [{"id": p.id, "cups": p.cups_code, "name": p.name, "section_id": p.section_id, "section": sec,
             "needs_review": p.needs_review, "monthly_controls": p.monthly_controls or 0,
             "has_recipe": p.id in con_receta} for p, sec in (await db.execute(consulta)).all()]


async def actualizar_cups(db: AsyncSession, procedure_id: int, data: dict, user_id: uuid.UUID) -> dict:
    """Controles por mes, sección y marca de revisado de un examen."""
    proc = await db.get(Procedure, procedure_id)
    if proc is None:
        raise NotFoundError("Procedimiento no encontrado")
    antes = {"controles_mes": proc.monthly_controls, "seccion_id": proc.section_id, "por_revisar": proc.needs_review,
             "reactivo_principal": proc.main_product_id}
    if data.get("monthly_controls") is not None:
        proc.monthly_controls = int(data["monthly_controls"])
    if data.get("section_id") is not None:
        if await db.get(LabSection, data["section_id"]) is None:
            raise NotFoundError("Sección no encontrada")
        proc.section_id = data["section_id"]
    if data.get("reviewed") is not None:
        proc.needs_review = not data["reviewed"]
    if data.get("name"):
        proc.name = data["name"].strip()[:300]
    if "main_product_id" in data:
        mp = data["main_product_id"]
        if mp is not None and not (await db.execute(select(ProcedureRecipe.id).where(
                ProcedureRecipe.procedure_id == proc.id, ProcedureRecipe.product_id == mp,
                ProcedureRecipe.is_required.is_(True)))).first():
            raise BusinessRuleError("El reactivo principal debe ser un insumo obligatorio de la receta del examen")
        proc.main_product_id = mp
    despues = {"controles_mes": proc.monthly_controls, "seccion_id": proc.section_id, "por_revisar": proc.needs_review,
               "reactivo_principal": proc.main_product_id}
    cambios = []
    if antes["controles_mes"] != despues["controles_mes"]:
        cambios.append(f"controles por mes de {antes['controles_mes']} a {despues['controles_mes']}")
    if antes["seccion_id"] != despues["seccion_id"]:
        cambios.append("sección")
    if antes["reactivo_principal"] != despues["reactivo_principal"]:
        cambios.append("reactivo principal del plan de compras")
    if antes["por_revisar"] and not despues["por_revisar"]:
        cambios.append("lo marcó como revisado")
    await registrar_auditoria(
        db, user_id=user_id, action="update", entity_type="procedure", entity_id=proc.id,
        old_values=antes, new_values=despues,
        description=(f"{await nombre_usuario(db, user_id)} actualizó el examen {proc.cups_code} {proc.name}: "
                     + (", ".join(cambios) or "sin cambios") + "."),
    )
    await db.flush()
    return (await listar_cups(db, q=proc.cups_code))[0] if proc.is_active else {"id": proc.id}


async def marcar_revisados(db: AsyncSession, ids: list[int], user_id: uuid.UUID) -> int:
    procs = (await db.execute(select(Procedure).where(Procedure.id.in_(ids), Procedure.needs_review.is_(True)))).scalars().all()
    for p in procs:
        p.needs_review = False
    if procs:
        await registrar_auditoria(
            db, user_id=user_id, action="update", entity_type="procedure", entity_id=None,
            new_values={"revisados": [p.cups_code for p in procs]},
            description=(f"{await nombre_usuario(db, user_id)} marcó como revisados {len(procs)} exámenes creados "
                         f"desde Enterprise ({', '.join(p.cups_code for p in procs[:10])}{'…' if len(procs) > 10 else ''})."),
        )
    return len(procs)


# --- PORTAFOLIO por examen -----------------------------------------------------------------------

async def portafolio(db: AsyncSession, periodo: str, section_id: int | None = None) -> dict:
    """PORTAFOLIO del mes destino `periodo` (AAAA-MM), por examen, con los parámetros del pedido
    (system_config): pruebas de los meses base, promedio de los meses con datos, + margen de
    seguridad, + controles del examen, por los días de cobertura (37 = 1 mes y 1 semana).
    Los exámenes que se remiten salen con su producción pero sin consumo (`processed_in_lab`)."""
    y, m = production_service._parse_periodo(periodo)
    par = await production_service.parametros_pedido(db)
    factor = par["dias_cobertura"] / 30
    base = [production_service._mes_anterior(y, m, i) for i in range(par["meses_base"], 0, -1)]
    claves = [production_service.periodo_txt(a, b) for a, b in base]
    datos, fuentes = await production_service.produccion_mensual(db, base)
    con_dato = [c for c in claves if fuentes[c]]

    ids = {pid for (pid, _c) in datos}
    procs_q = select(Procedure, LabSection.name).outerjoin(LabSection, LabSection.id == Procedure.section_id).where(
        Procedure.id.in_(ids) | (Procedure.monthly_controls > 0))
    if section_id:
        procs_q = procs_q.where(Procedure.section_id == section_id)
    filas = []
    for p, sec in (await db.execute(procs_q)).all():
        procesa = bool(p.processed_in_lab) and p.cups_code not in par["cups_no_procesados"]
        valores = {c: (datos.get((p.id, c), 0.0) if fuentes[c] else None) for c in claves}
        suma = sum(v for v in valores.values() if v)
        prom = (sum(valores[c] or 0 for c in con_dato) / len(con_dato)) if con_dato else None
        adicional = prom * par["margen"] if prom is not None else None
        controles = p.monthly_controls or 0
        total = (math.ceil((prom + adicional + controles) * factor - 1e-9)
                 if prom is not None and procesa else (0 if not procesa else None))
        filas.append({
            "procedure_id": p.id, "cups": p.cups_code, "name": p.name, "section_id": p.section_id, "section": sec,
            "needs_review": p.needs_review, "processed_in_lab": procesa,
            "months": [{"period": c, "value": valores[c]} for c in claves],
            "sum_5_months": suma, "avg_3_months": None if prom is None else round(prom, 2),
            "additional_20": None if adicional is None else round(adicional, 2),
            "controls": controles, "total_month": total,
        })
    filas.sort(key=lambda r: (not r["processed_in_lab"], r["section"] or "~", -(r["total_month"] or 0)))
    return {
        "period": periodo, "label": period_service.nombre_periodo(y, m),
        "months": [{"period": c, "label": period_service.MESES[int(c[5:]) - 1][:3].capitalize() + " " + c[:4],
                    "source": fuentes[c]} for c in claves],
        "months_with_data": len(con_dato), "avg_months": con_dato,
        "parameters": {"base_months": par["meses_base"], "safety_percent": round(par["margen"] * 100),
                       "coverage_days": par["dias_cobertura"]},
        "rows": filas,
        "totals": {
            "exams": len(filas), "sum_5_months": sum(r["sum_5_months"] for r in filas),
            "avg_3_months": round(sum(r["avg_3_months"] or 0 for r in filas if r["processed_in_lab"]), 2),
            "controls": sum(r["controls"] for r in filas if r["processed_in_lab"]),
            "total_month": sum(r["total_month"] or 0 for r in filas),
        },
    }


# --- Plan de compras por examen ("DRA PILAR") -----------------------------------------------------

DIAS_URGENTE = 15


async def plan_compras(db: AsyncSession, periodo: str, section_id: int | None = None) -> dict:
    """Por examen: pruebas proyectadas (promedio de los meses base + margen, por los días de cobertura)
    + controles, frente a las pruebas que alcanzan con el stock útil, lo que tienen los bacteriólogos
    (Kardex) y lo ya pedido del reactivo principal de su receta. Kits redondeados al más cercano.
    Los controles cuentan UNA vez por reactivo en el total de compra (Dra. Pilar).

    Reactivo principal = el insumo obligatorio de la receta que más pesa en el costo por prueba.
    Si varios exámenes usan el mismo reactivo, el stock es compartido: cada fila lo muestra completo
    (con la marca «compartido») y el total de compra se calcula UNA vez por reactivo con la demanda
    sumada. El pedido real se genera por reactivo en «Estadística de pedidos»."""
    port = await portafolio(db, periodo, section_id)
    pids = [r["procedure_id"] for r in port["rows"]]
    recetas: dict[int, list[tuple[int, float]]] = defaultdict(list)
    for proc_id, prod_id, qty in (await db.execute(
        select(ProcedureRecipe.procedure_id, ProcedureRecipe.product_id, ProcedureRecipe.quantity_per_test)
        .where(ProcedureRecipe.procedure_id.in_(pids), ProcedureRecipe.is_required.is_(True))
    )).all():
        recetas[proc_id].append((prod_id, float(qty)))
    prod_ids = sorted({pid for items in recetas.values() for pid, _ in items})
    productos = {p.id: (p, unidad) for p, unidad in (await db.execute(
        select(Product, MeasurementUnit.abbreviation).outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
        .where(Product.id.in_(prod_ids)))).all()}
    precios = await recipe_service.precios_unitarios(db, prod_ids)
    exist = lot_service.existencias_por_producto(hoy_bogota())
    util = {pid: float(u or 0) for pid, u in (await db.execute(
        select(exist.c.product_id, exist.c.useful).where(exist.c.product_id.in_(prod_ids)))).all()}
    pendiente = await purchase_order_service.pendiente_en_pedidos(db, prod_ids)
    from app.services import kardex_service
    en_poder = await kardex_service.saldos_en_poder(db, prod_ids)
    factor = port["parameters"]["coverage_days"] / 30
    margen = port["parameters"]["safety_percent"] / 100

    elegido = dict((await db.execute(select(Procedure.id, Procedure.main_product_id).where(
        Procedure.id.in_(pids), Procedure.main_product_id.is_not(None)))).all())
    principal: dict[int, tuple[int, float]] = {}
    automatico: set[int] = set()
    for proc_id, items in recetas.items():
        fijo = [it for it in items if it[0] == elegido.get(proc_id)]
        if fijo:
            principal[proc_id] = fijo[0]
        else:
            principal[proc_id] = max(items, key=lambda it: (precios.get(it[0], (0.0, None))[0] * it[1], it[1]))
            automatico.add(proc_id)
    usos = Counter(prod for prod, _ in principal.values())
    cups_por_reactivo: dict[int, list[str]] = defaultdict(list)

    filas = []
    demanda_reactivo: dict[int, float] = defaultdict(float)  # en unidades del producto, sin controles
    controles_reactivo: dict[int, float] = defaultdict(float)  # pruebas de control, UNA vez por reactivo
    for r in port["rows"]:
        prom = r["avg_3_months"]
        proyectadas = math.ceil(prom * (1 + margen) * factor - 1e-9) if prom is not None else None
        controles_cob = math.ceil(r["controls"] * factor - 1e-9)
        total = (proyectadas or 0) + controles_cob if proyectadas is not None else None
        fila = {
            "procedure_id": r["procedure_id"], "cups": r["cups"], "name": r["name"], "section": r["section"],
            "needs_review": r["needs_review"], "projected_tests": proyectadas, "controls": r["controls"],
            "total_tests": total, "product_id": None, "product_name": None, "unit": None, "qty_per_test": None,
            "tests_per_kit": None, "price_per_kit": None, "cost_per_test": None, "total_reagent_value": None,
            "stock_tests": None, "stock_kits": None, "pending_tests": None, "balance_tests": None,
            "coverage_days": None, "kits_to_buy": None, "purchase_value": None, "shared_with": [], "status": "",
            "main_auto": r["procedure_id"] in automatico,
            "recipe_products": [{"product_id": pid, "name": productos[pid][0].name}
                                for pid, _q in recetas.get(r["procedure_id"], []) if pid in productos],
        }
        if not r["processed_in_lab"]:
            fila.update({"status": "se_remite", "projected_tests": 0, "total_tests": 0})
        elif r["procedure_id"] not in principal:
            fila["status"] = "sin_receta"
        elif total is None:
            fila["status"] = "sin_datos"
        else:
            prod_id, qty = principal[r["procedure_id"]]
            prod, unidad = productos[prod_id]
            precio = precios.get(prod_id, (0.0, None))[0]
            rend = float(prod.units_per_presentation or 0)
            cups_por_reactivo[prod_id].append(r["cups"])
            fila.update({"product_id": prod_id, "product_name": prod.name, "unit": unidad, "qty_per_test": qty,
                         "cost_per_test": round(precio * qty, 2), "total_reagent_value": round(total * precio * qty, 2)})
            demanda_reactivo[prod_id] += (proyectadas or 0) * qty
            # Controles: una sola vez por reactivo aunque sirva a varios exámenes (Dra. Pilar)
            controles_reactivo[prod_id] = max(controles_reactivo[prod_id], controles_cob * qty)
            if qty <= 0 or rend <= 0:
                fila["status"] = "sin_rendimiento"
            else:
                por_kit = rend / qty
                en_stock = (util.get(prod_id, 0.0) + en_poder.get(prod_id, 0.0)) / qty
                pedidas = float(pendiente.get(prod_id) or 0) / qty
                falta = total - en_stock - pedidas
                kits = production_service.redondear_cajas(falta / por_kit) if falta > 0 else 0
                diario = total / 30 if total else 0
                cobertura = (en_stock / diario) if diario else None
                fila.update({
                    "tests_per_kit": round(por_kit, 2), "price_per_kit": round(precio * rend, 2),
                    "stock_tests": round(en_stock, 1),
                    "stock_kits": round((util.get(prod_id, 0.0) + en_poder.get(prod_id, 0.0)) / rend, 2),
                    "holders_tests": round(en_poder.get(prod_id, 0.0) / qty, 1),
                    "pending_tests": round(pedidas, 1), "balance_tests": round(en_stock + pedidas - total, 1),
                    "coverage_days": None if cobertura is None else round(cobertura, 1),
                    "kits_to_buy": kits, "purchase_value": round(kits * rend * precio, 2),
                    "status": ("comprar_urgente" if kits and cobertura is not None and cobertura < DIAS_URGENTE
                               else "comprar" if kits else "suficiente"),
                })
        filas.append(fila)
    for f in filas:
        if f["product_id"] and usos[f["product_id"]] > 1:
            f["shared_with"] = [c for c in cups_por_reactivo[f["product_id"]] if c != f["cups"]]

    # Total de compra por reactivo, con la demanda sumada de todos sus exámenes (sin contar dos veces el stock)
    por_reactivo = []
    for prod_id, demanda in demanda_reactivo.items():
        prod, unidad = productos[prod_id]
        rend = float(prod.units_per_presentation or 0)
        if rend <= 0:
            continue
        precio = precios.get(prod_id, (0.0, None))[0]
        # Controles del reactivo: los del catálogo si están; si no, el mayor de sus exámenes (una vez)
        ctrl_prod = float(prod.monthly_controls or 0) * factor
        demanda += ctrl_prod if ctrl_prod > 0 else controles_reactivo[prod_id]
        falta = demanda - util.get(prod_id, 0.0) - en_poder.get(prod_id, 0.0) - float(pendiente.get(prod_id) or 0)
        kits = production_service.redondear_cajas(falta / rend) if falta > 0 else 0
        por_reactivo.append({"product_id": prod_id, "product_name": prod.name, "unit": unidad,
                             "exams": sorted(cups_por_reactivo[prod_id]), "demand": round(demanda, 2),
                             "useful_stock": round(util.get(prod_id, 0.0), 2),
                             "holders_stock": round(en_poder.get(prod_id, 0.0), 2),
                             "pending": round(float(pendiente.get(prod_id) or 0), 2), "per_kit": rend,
                             "kits_to_buy": kits, "purchase_value": round(kits * rend * precio, 2)})
    por_reactivo.sort(key=lambda x: -x["purchase_value"])
    orden = {"comprar_urgente": 0, "comprar": 1, "sin_rendimiento": 2, "sin_receta": 3, "sin_datos": 4, "suficiente": 5,
             "se_remite": 6}
    filas.sort(key=lambda f: (orden.get(f["status"], 9), -(f["total_tests"] or 0)))
    estados = Counter(f["status"] for f in filas)
    return {
        "period": port["period"], "label": port["label"], "months": port["months"], "avg_months": port["avg_months"],
        "parameters": port["parameters"], "rows": filas, "by_reagent": por_reactivo,
        "summary": {
            "exams": len(filas), "urgent": estados["comprar_urgente"], "to_buy": estados["comprar"],
            "enough": estados["suficiente"], "no_recipe": estados["sin_receta"],
            "no_yield": estados["sin_rendimiento"], "no_data": estados["sin_datos"], "referred": estados["se_remite"],
            "reagents_to_buy": sum(1 for x in por_reactivo if x["kits_to_buy"]),
            "purchase_value": round(sum(x["purchase_value"] for x in por_reactivo), 2),
        },
    }


# --- Excel ---------------------------------------------------------------------------------------

def _reglas(data: dict) -> str:
    p = data["parameters"]
    return (f"Base: {p['base_months']} meses anteriores (promedio de los meses con datos) + {p['safety_percent']} %; "
            f"alcanza para {p['coverage_days']} días")


def reporte_portafolio(data: dict, plan: dict | None = None) -> Report:
    meses = [Col(mes["label"], f"m{i}", "int", width=11, total=True) for i, mes in enumerate(data["months"])]
    filas = [{**r, **{f"m{i}": v["value"] for i, v in enumerate(r["months"])},
              "estado": "Se remite" if not r["processed_in_lab"] else "Por revisar" if r["needs_review"] else ""}
             for r in data["rows"]]
    hojas = [Sheet(
        name="PORTAFOLIO", group_by="section", group_label=lambda s: s or "Sin sección",
        columns=[Col("CUPS", "cups", width=11), Col("Examen", "name", width=46), *meses,
                 Col("Suma de los meses", "sum_5_months", "int", width=12, total=True),
                 Col("Promedio", "avg_3_months", "qty", width=13, total=True),
                 Col(f"+{data['parameters']['safety_percent']} %", "additional_20", "qty", width=11, total=True),
                 Col("Controles", "controls", "int", width=11, total=True),
                 Col("Consumo total mes", "total_month", "int", width=15, total=True),
                 Col("Estado", "estado", width=12)],
        rows=filas,
        notes=["Consumo total = (promedio de los meses con datos + margen + controles del examen) × días de cobertura ÷ 30.",
               "Los exámenes que se remiten a otro laboratorio salen con su producción pero sin consumo.",
               "Meses sin importación ni exámenes registrados quedan vacíos y no cuentan en el promedio."],
    )]
    if plan and plan.get("by_reagent"):
        reactivos = [x for x in plan["by_reagent"] if x["kits_to_buy"]]
        if reactivos:
            hojas.append(Sheet(
                name="Qué pedir", columns=[
                    Col("Reactivo", "product_name", width=40), Col("Unidad", "unit", width=10),
                    Col("Exámenes que lo usan", "exams_txt", width=34),
                    Col("Demanda del mes", "demand", "qty", width=14),
                    Col("Stock útil", "useful_stock", "qty", width=12),
                    Col("En bacteriólogos", "holders_stock", "qty", width=14),
                    Col("Ya pedido", "pending", "qty", width=12),
                    Col("Rend. por kit", "per_kit", "qty", width=12),
                    Col("Kits a comprar", "kits_to_buy", "int", width=14, total=True),
                    Col("Valor estimado", "purchase_value", "money", width=16, total=True),
                ], rows=[{**x, "exams_txt": ", ".join(x["exams"])} for x in reactivos],
                notes=[
                    "Esta hoja resume los reactivos que necesitan reposición según el portafolio.",
                    "Solo aparecen reactivos con kits a comprar > 0 (los que tienen stock suficiente se omiten).",
                    "El valor estimado usa el costo promedio ponderado actual del reactivo.",
                    "Para el detalle completo por examen, descarga el plan de compras desde esa página.",
                ],
            ))
        s = plan["summary"]
        hojas.append(Sheet(
            name="Resumen", columns=[Col("Concepto", "concepto", width=40), Col("Valor", "valor", width=20)],
            rows=[
                {"concepto": "Total de exámenes en el portafolio", "valor": s["exams"]},
                {"concepto": "Exámenes que se remiten", "valor": s["referred"]},
                {"concepto": "Exámenes sin receta (no se puede calcular)", "valor": s["no_recipe"]},
                {"concepto": "Exámenes sin rendimiento del reactivo", "valor": s["no_yield"]},
                {"concepto": "Exámenes sin datos de producción", "valor": s["no_data"]},
                {"concepto": "Reactivos con stock suficiente", "valor": s["enough"]},
                {"concepto": "Reactivos a comprar", "valor": s["to_buy"]},
                {"concepto": "Reactivos URGENTES (< 15 días de cobertura)", "valor": s["urgent"]},
                {"concepto": "Total de reactivos distintos a pedir", "valor": s["reagents_to_buy"]},
                {"concepto": "Valor estimado total de la compra", "valor": f"${s['purchase_value']:,.0f}"},
            ],
            notes=[
                "Este resumen se calcula a partir del portafolio y el stock actual del laboratorio.",
                "Los exámenes sin receta o sin rendimiento necesitan completarse para incluirlos en el pedido.",
            ],
        ))
    return Report(
        title=f"PORTAFOLIO — pedido de {data['label']}",
        filename=f"portafolio_{data['period']}.xlsx",
        filters=[f"Mes destino: {data['label']}", _reglas(data)],
        sheets=hojas,
    )


ESTADOS_PLAN = {"comprar_urgente": "Comprar (urgente)", "comprar": "Comprar", "suficiente": "Suficiente",
                "sin_receta": "Sin receta", "sin_rendimiento": "Sin rendimiento", "sin_datos": "Sin datos",
                "se_remite": "Se remite"}


def reporte_plan(data: dict) -> Report:
    filas = [{**r, "estado": ESTADOS_PLAN.get(r["status"], r["status"]),
              "compartido": ", ".join(r["shared_with"])} for r in data["rows"]]
    return Report(
        title=f"Plan de compras por examen — {data['label']}",
        filename=f"plan_compras_{data['period']}.xlsx",
        filters=[f"Mes destino: {data['label']}", _reglas(data)],
        sheets=[
            Sheet(name="Por examen", columns=[
                Col("CUPS", "cups", width=11), Col("Examen", "name", width=40), Col("Sección", "section", width=18),
                Col("Pruebas proyectadas", "projected_tests", "int", width=12), Col("Controles", "controls", "int"),
                Col("Total pruebas", "total_tests", "int", width=12), Col("Reactivo principal", "product_name", width=34),
                Col("Pruebas por kit", "tests_per_kit", "qty"), Col("Costo por prueba", "cost_per_test", "money"),
                Col("Valor total reactivo", "total_reagent_value", "money", width=16, total=True),
                Col("Kits en stock", "stock_kits", "qty"), Col("Pruebas en stock", "stock_tests", "qty"),
                Col("Pruebas ya pedidas", "pending_tests", "qty"), Col("Saldo (pruebas)", "balance_tests", "qty"),
                Col("Cobertura (días)", "coverage_days", "qty"), Col("Kits a comprar", "kits_to_buy", "int"),
                Col("Estado", "estado", width=16), Col("Comparte reactivo con", "compartido", width=20),
            ], rows=filas, notes=[
                "Pruebas proyectadas = promedio de los meses con datos + margen, por los días de cobertura. Total = proyectadas + controles.",
                "Pruebas en stock incluye lo que tienen los bacteriólogos según su Kardex (también lo cargado en el equipo).",
                "Kits redondeados al entero más cercano (0,5 hacia arriba).",
                "El stock del reactivo se comparte entre los exámenes que lo usan: el total a comprar está en la hoja «Por reactivo».",
            ]),
            Sheet(name="Por reactivo", columns=[
                Col("Reactivo", "product_name", width=40), Col("Unidad", "unit", width=8),
                Col("Exámenes", "exams_txt", width=30), Col("Demanda del mes", "demand", "qty"),
                Col("Stock útil", "useful_stock", "qty"), Col("En poder de bacteriólogos", "holders_stock", "qty"),
                Col("Ya pedido", "pending", "qty"),
                Col("Por presentación", "per_kit", "qty"), Col("Presentaciones a comprar", "kits_to_buy", "int", total=True),
                Col("Valor estimado", "purchase_value", "money", width=16, total=True),
            ], rows=[{**x, "exams_txt": ", ".join(x["exams"])} for x in data["by_reagent"]]),
        ],
    )
