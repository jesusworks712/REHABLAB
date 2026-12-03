"""Carga masiva desde Excel: productos, procedimientos (CUPS) y recetas de consumo.

Siempre en dos pasos: vista previa (qué se crearía, qué ya existe y qué tiene errores) y
confirmación. Al confirmar solo se crean las filas válidas y nuevas.

No se crean duplicados por nombres distintos del mismo producto: un producto ya existe si
coincide el código interno, el código SKYLAB o el nombre normalizado (sin tildes, mayúsculas
ni signos). Lo que ya existe no se modifica.
"""

import io
import uuid
from typing import Literal

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.procedure import Procedure, ProcedureRecipe
from app.models.product import LabSection, MeasurementUnit, Product
from app.services import costing_service, inventory_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.product_service import calcular_estado_invima
from app.utils.spreadsheet import booleano, fecha, leer_tabla, normalizar, numero, texto

Tipo = Literal["products", "procedures", "recipes"]

COLUMNAS: dict[str, list[tuple[str, tuple[str, ...], bool, str]]] = {
    # campo, sinónimos, obligatorio, ejemplo
    "products": [
        ("name", ("nombre", "producto", "nombre producto", "descripcion", "reactivo", "insumo"), True, "Glucosa liquiform 2x250 ml"),
        ("internal_code", ("codigo interno", "codigo", "cod interno", "referencia interna"), False, "QUI-099"),
        ("skylab_code", ("codigo skylab", "skylab", "cod skylab"), False, "SKY-12345"),
        ("generic_name", ("nombre generico", "generico"), False, "Glucosa"),
        ("brand", ("marca", "fabricante"), False, "Labtest"),
        ("presentation", ("presentacion",), False, "Kit 2 x 250 ml"),
        ("section", ("seccion", "area"), True, "Química Clínica"),
        ("unit", ("unidad", "unidad de medida", "um"), True, "ml"),
        ("units_per_presentation", ("rendimiento", "unidades por presentacion", "rendimiento por presentacion", "contenido"), False, "500"),
        ("monthly_controls", ("controles", "controles y validaciones", "controles mensuales"), False, "20"),
        ("stock_minimum", ("stock minimo", "minimo"), False, "250"),
        ("stock_maximum", ("stock maximo", "maximo"), False, "1500"),
        ("invima_registry", ("registro invima", "invima"), False, "INVIMA 2020RD-0001234"),
        ("invima_expiry_date", ("vencimiento invima", "fecha vencimiento invima"), False, "31/12/2028"),
        ("is_reagent", ("reactivo", "es reactivo"), False, "Sí"),
        ("requires_refrigeration", ("refrigeracion", "requiere refrigeracion", "cadena de frio"), False, "Sí"),
    ],
    "procedures": [
        ("cups_code", ("cups", "codigo cups", "codigo", "codigo prueba"), True, "903841"),
        ("name", ("nombre", "procedimiento", "examen", "prueba", "descripcion"), True, "Glucosa en suero"),
        ("section", ("seccion", "area"), True, "Química Clínica"),
        ("estimated_minutes", ("minutos", "tiempo", "minutos estimados", "duracion"), False, "10"),
        ("description", ("observaciones", "detalle", "notas"), False, ""),
    ],
    "recipes": [
        ("cups_code", ("cups", "codigo cups", "codigo prueba", "procedimiento"), True, "903841"),
        ("product", ("producto", "insumo", "reactivo", "codigo producto", "nombre producto"), True, "QUI-099"),
        ("quantity_per_test", ("cantidad", "cantidad por prueba", "consumo", "consumo por prueba"), True, "2.5"),
        ("is_required", ("obligatorio", "requerido"), False, "Sí"),
        ("notes", ("notas", "observaciones"), False, ""),
    ],
}
TITULOS = {"products": "productos", "procedures": "procedimientos CUPS", "recipes": "recetas de consumo"}


def plantilla(tipo: Tipo) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Datos"
    cols = COLUMNAS[tipo]
    encabezados = [syns[0].capitalize() + (" *" if req else "") for _, syns, req, _ in cols]
    ws.append([h.replace(" *", "") for h in encabezados])
    ws.append([ej for *_, ej in cols])
    for i, (_, _, req, _) in enumerate(cols, start=1):
        c = ws.cell(row=1, column=i)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="1D6EF1" if req else "64748B")
        ws.column_dimensions[c.column_letter].width = 24
    ayuda = wb.create_sheet("Instrucciones")
    ayuda.append([f"Plantilla de carga masiva de {TITULOS[tipo]} — RehabLab"])
    ayuda.append(["Columnas en azul: obligatorias. En gris: opcionales. Borre la fila de ejemplo antes de cargar."])
    ayuda.append(["Nombres de columna aceptados (cualquiera de ellos):"])
    for campo, syns, req, _ in cols:
        ayuda.append([campo, "obligatoria" if req else "opcional", ", ".join(syns)])
    if tipo == "products":
        ayuda.append(["Sección: nombre o código (QUI, HEM…). Unidad: abreviatura (ml, und, test) o nombre."])
        ayuda.append(["Rendimiento: unidades de medida que trae cada presentación (p. ej. kit de 100 pruebas → 100)."])
        ayuda.append(["Un producto que ya existe (mismo código interno, código SKYLAB o nombre) no se duplica ni se modifica."])
    if tipo == "recipes":
        ayuda.append(["Producto: código interno, código SKYLAB o nombre exacto. Cantidad en la unidad del producto."])
    ayuda["A1"].font = Font(bold=True, size=13)
    ayuda.column_dimensions["A"].width = 28
    ayuda.column_dimensions["C"].width = 90
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


async def _catalogos(db: AsyncSession) -> tuple[dict, dict]:
    secciones = {}
    for sid, name, code in (await db.execute(select(LabSection.id, LabSection.name, LabSection.code))).all():
        secciones[normalizar(name)] = sid
        if code:
            secciones[normalizar(code)] = sid
    unidades = {}
    for uid, name, abbr in (await db.execute(select(MeasurementUnit.id, MeasurementUnit.name, MeasurementUnit.abbreviation))).all():
        unidades[normalizar(name)] = uid
        unidades[normalizar(abbr)] = uid
    return secciones, unidades


def _sinonimos(tipo: Tipo) -> dict[str, tuple[str, ...]]:
    return {campo: syns for campo, syns, _, _ in COLUMNAS[tipo]}


async def analizar(db: AsyncSession, tipo: Tipo, content: bytes, filename: str) -> dict:
    mapeo, _, filas = leer_tabla(content, filename, _sinonimos(tipo))
    faltan = [syns[0] for campo, syns, req, _ in COLUMNAS[tipo] if req and campo not in mapeo]
    if faltan:
        from app.services.exceptions import BusinessRuleError
        raise BusinessRuleError("Faltan columnas obligatorias: " + ", ".join(f"«{f}»" for f in faltan))
    analizador = {"products": _productos, "procedures": _procedimientos, "recipes": _recetas}[tipo]
    resultado = await analizador(db, filas)
    return {
        "type": tipo,
        "columns": [syns[0] for campo, syns, _, _ in COLUMNAS[tipo] if campo in mapeo],
        "rows": resultado,
        "summary": {
            "total": len(resultado),
            "new": sum(1 for r in resultado if r["status"] == "nuevo"),
            "existing": sum(1 for r in resultado if r["status"] == "existe"),
            "errors": sum(1 for r in resultado if r["status"] == "error"),
        },
    }


def _fila(n: int, status: str, label: str, message: str | None = None, values: dict | None = None) -> dict:
    return {"row": n, "status": status, "label": label, "message": message, "values": values or {}}


async def _productos(db: AsyncSession, filas: list[dict]) -> list[dict]:
    secciones, unidades = await _catalogos(db)
    existentes = (await db.execute(select(Product.name, Product.internal_code, Product.skylab_code))).all()
    nombres = {normalizar(n) for n, _, _ in existentes}
    codigos = {normalizar(c) for _, c, _ in existentes if c}
    skylab = {normalizar(s) for _, _, s in existentes if s}
    vistos_nombre, vistos_codigo = set(), set()
    out = []
    for i, f in enumerate(filas, start=2):
        nombre = texto(f.get("name"))
        if not nombre:
            out.append(_fila(i, "error", "—", "Falta el nombre"))
            continue
        n, code, sky = normalizar(nombre), texto(f.get("internal_code")), texto(f.get("skylab_code"))
        if n in nombres or (code and normalizar(code) in codigos) or (sky and normalizar(sky) in skylab):
            out.append(_fila(i, "existe", nombre, "Ya existe en el catálogo (mismo nombre o código): no se modifica"))
            continue
        if n in vistos_nombre or (code and normalizar(code) in vistos_codigo):
            out.append(_fila(i, "error", nombre, "Repetido dentro del archivo"))
            continue
        errores = []
        sec = secciones.get(normalizar(f.get("section")))
        if sec is None:
            errores.append(f"Sección «{texto(f.get('section')) or ''}» no existe")
        uni = unidades.get(normalizar(f.get("unit")))
        if uni is None:
            errores.append(f"Unidad «{texto(f.get('unit')) or ''}» no existe")
        rend = numero(f.get("units_per_presentation"))
        if rend is not None and rend <= 0:
            errores.append("El rendimiento debe ser mayor que cero")
        smin, smax = numero(f.get("stock_minimum")) or 0, numero(f.get("stock_maximum"))
        if smin < 0 or (smax is not None and smax < smin):
            errores.append("Stock mínimo/máximo inválido")
        inv, inv_fecha = texto(f.get("invima_registry")), fecha(f.get("invima_expiry_date"))
        if f.get("invima_expiry_date") not in (None, "") and inv_fecha is None:
            errores.append("Fecha de vencimiento INVIMA inválida (use DD/MM/AAAA)")
        if inv_fecha and not inv:
            errores.append("Hay vencimiento INVIMA sin registro")
        if errores:
            out.append(_fila(i, "error", nombre, "; ".join(errores)))
            continue
        vistos_nombre.add(n)
        if code:
            vistos_codigo.add(normalizar(code))
        values = {
            "name": nombre[:300], "internal_code": code, "skylab_code": sky,
            "generic_name": texto(f.get("generic_name")), "brand": texto(f.get("brand")),
            "presentation": texto(f.get("presentation")), "section_id": sec, "unit_id": uni,
            "units_per_presentation": rend or 1, "monthly_controls": numero(f.get("monthly_controls")) or 0,
            "stock_minimum": smin, "stock_maximum": smax, "invima_registry": inv,
            "invima_expiry_date": inv_fecha.isoformat() if inv_fecha else None,
            "is_reagent": bool(booleano(f.get("is_reagent"))),
            "requires_refrigeration": bool(booleano(f.get("requires_refrigeration"))),
        }
        aviso = None if rend else "Sin rendimiento: queda en 1 (pendiente de validar)"
        out.append(_fila(i, "nuevo", nombre, aviso, values))
    return out


async def _procedimientos(db: AsyncSession, filas: list[dict]) -> list[dict]:
    secciones, _ = await _catalogos(db)
    existentes = {c.upper() for c in (await db.execute(select(Procedure.cups_code))).scalars()}
    vistos, out = set(), []
    for i, f in enumerate(filas, start=2):
        cups = (texto(f.get("cups_code")) or "").upper().replace(" ", "")
        nombre = texto(f.get("name"))
        label = f"{cups} {nombre or ''}".strip()
        if not cups or not nombre:
            out.append(_fila(i, "error", label or "—", "Faltan el código CUPS o el nombre"))
            continue
        if cups in existentes:
            out.append(_fila(i, "existe", label, "El CUPS ya existe: no se modifica"))
            continue
        if cups in vistos:
            out.append(_fila(i, "error", label, "CUPS repetido dentro del archivo"))
            continue
        sec = secciones.get(normalizar(f.get("section")))
        minutos = numero(f.get("estimated_minutes"))
        errores = []
        if sec is None:
            errores.append(f"Sección «{texto(f.get('section')) or ''}» no existe")
        if minutos is not None and not (1 <= minutos <= 1440):
            errores.append("Minutos fuera de rango (1–1440)")
        if errores:
            out.append(_fila(i, "error", label, "; ".join(errores)))
            continue
        vistos.add(cups)
        out.append(_fila(i, "nuevo", label, None, {
            "cups_code": cups[:20], "name": nombre[:300], "section_id": sec,
            "estimated_minutes": int(minutos) if minutos else None, "description": texto(f.get("description")),
        }))
    return out


async def _recetas(db: AsyncSession, filas: list[dict]) -> list[dict]:
    procs = {c.upper(): (pid, n) for pid, c, n in (await db.execute(select(Procedure.id, Procedure.cups_code, Procedure.name))).all()}
    prods = (await db.execute(select(Product.id, Product.name, Product.internal_code, Product.skylab_code)
                              .where(Product.is_active.is_(True)))).all()
    por_clave: dict[str, set[int]] = {}
    nombres = {}
    for pid, name, code, sky in prods:
        nombres[pid] = name
        for k in (name, code, sky):
            if k:
                por_clave.setdefault(normalizar(k), set()).add(pid)
    existentes = {(a, b) for a, b in (await db.execute(select(ProcedureRecipe.procedure_id, ProcedureRecipe.product_id))).all()}
    vistos, out = set(), []
    for i, f in enumerate(filas, start=2):
        cups = (texto(f.get("cups_code")) or "").upper().replace(" ", "")
        ref = texto(f.get("product"))
        label = f"{cups} · {ref or '—'}"
        proc = procs.get(cups)
        cands = por_clave.get(normalizar(ref), set())
        cantidad = numero(f.get("quantity_per_test"))
        errores = []
        if proc is None:
            errores.append(f"CUPS «{cups}» no existe")
        if not cands:
            errores.append(f"Producto «{ref or ''}» no encontrado")
        elif len(cands) > 1:
            errores.append(f"«{ref}» coincide con varios productos: use el código interno")
        if cantidad is None or cantidad <= 0:
            errores.append("Cantidad por prueba inválida")
        if errores:
            out.append(_fila(i, "error", label, "; ".join(errores)))
            continue
        prod = next(iter(cands))
        label = f"{cups} {proc[1]} · {nombres[prod]}"
        if (proc[0], prod) in existentes:
            out.append(_fila(i, "existe", label, "El insumo ya está en la receta: no se modifica"))
            continue
        if (proc[0], prod) in vistos:
            out.append(_fila(i, "error", label, "Repetido dentro del archivo"))
            continue
        vistos.add((proc[0], prod))
        obligatorio = booleano(f.get("is_required"))
        out.append(_fila(i, "nuevo", label, None, {
            "procedure_id": proc[0], "product_id": prod, "quantity_per_test": cantidad,
            "is_required": True if obligatorio is None else obligatorio, "notes": texto(f.get("notes")),
        }))
    return out


async def importar(db: AsyncSession, tipo: Tipo, content: bytes, filename: str, user_id: uuid.UUID) -> dict:
    analisis = await analizar(db, tipo, content, filename)
    nuevos = [r for r in analisis["rows"] if r["status"] == "nuevo"]
    creados = []
    actor = await nombre_usuario(db, user_id)
    for r in nuevos:
        v = dict(r["values"])
        if tipo == "products":
            from datetime import date as _date
            inv_fecha = _date.fromisoformat(v["invima_expiry_date"]) if v["invima_expiry_date"] else None
            v["invima_expiry_date"] = inv_fecha
            obj = Product(**v, invima_status=calcular_estado_invima(v["invima_registry"], inv_fecha))
            entity, desc = "product", f"{actor} creó el producto «{v['name']}» por carga masiva desde «{filename}»."
        elif tipo == "procedures":
            obj = Procedure(**v)
            entity, desc = "procedure", f"{actor} creó el procedimiento {v['cups_code']} «{v['name']}» por carga masiva."
        else:
            unit = (await db.execute(select(Product.unit_id).where(Product.id == v["product_id"]))).scalar_one()
            obj = ProcedureRecipe(**v, unit_id=unit)
            entity, desc = "procedure_recipe", f"{actor} agregó a la receta {r['label']} ({v['quantity_per_test']:g} por prueba) por carga masiva."
        db.add(obj)
        await db.flush()
        await registrar_auditoria(db, user_id=user_id, action="create", entity_type=entity, entity_id=obj.id,
                                  new_values={k: (str(x) if hasattr(x, "isoformat") else x) for k, x in v.items()},
                                  description=desc)
        creados.append(r["label"])
    if tipo == "products" and creados:
        await inventory_service.refrescar_stock(db)
    if tipo == "procedures" and creados:
        await costing_service.recalcular_asignaciones(db)
    s = analisis["summary"]
    await registrar_auditoria(
        db, user_id=user_id, action="import", entity_type="bulk_import", entity_id=None,
        new_values={"tipo": tipo, "archivo": filename, **s},
        description=(f"{actor} hizo una carga masiva de {TITULOS[tipo]} desde «{filename}»: {len(creados)} creados, "
                     f"{s['existing']} ya existían y {s['errors']} filas con error."),
    )
    return {**analisis, "created": len(creados)}
