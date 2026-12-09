"""Kardex del bacteriólogo en Excel con la forma del formato del laboratorio.

Formato de referencia: «FORMATO KARDEX LABORATORIO CLINICO», código AD-LAB-FOK-01, versión 2
(Kardex 2026 de Luis Palencia, dic. 2026). Una hoja por mes, bloques por tipo (reactivos,
auxiliares, controles, calibradores, diluyentes, soluciones de lavado, insumos), hasta tres lotes
con su vencimiento y días por vencer (semáforo), registro INVIMA, clasificación del riesgo, saldo
anterior, entradas por día, total, salidas por día (1–31), total y saldo.
"""

from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from app.utils.excel import APP_NAME

CODIGO_FORMATO = "AD-LAB-FOK-01"
VERSION_FORMATO = "2"

_THIN = Side(style="thin", color="B7C0CC")
_BORDE = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)
_HDR = PatternFill("solid", fgColor="1E3A5F")
_BLOQUE = PatternFill("solid", fgColor="DDE6F0")
# Semáforo de lotes (Dra. Pilar): rojo < 6 meses, amarillo 6–12 meses, verde > 1 año, rojo oscuro vencido
_VERDE, _AMARILLO = PatternFill("solid", fgColor="C6EFCE"), PatternFill("solid", fgColor="FFEB9C")
_ROJO, _VENCIDO = PatternFill("solid", fgColor="FFC7CE"), PatternFill("solid", fgColor="C00000")


def _semaforo(dias: int) -> PatternFill:
    if dias < 0:
        return _VENCIDO
    if dias < 180:
        return _ROJO
    return _AMARILLO if dias <= 365 else _VERDE


def _n(v: float) -> float | int:
    return int(v) if float(v).is_integer() else round(v, 2)


def construir(grid: dict, lab_name: str) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = grid["label"][:31]
    rows = grid["rows"]
    dias = grid["days_in_month"]
    dias_entrada = sorted({d["day"] for r in rows for d in r["days"] if d["ingreso"]})

    fijas = ["N.º", "Reactivo", "Marca", "Presentación", "Unidad"]
    lotes = [x for i in (1, 2, 3) for x in (f"Lote {i}", f"F.V {i}", f"Días {i}")]
    info = ["Reg. INVIMA", "Clasificación del riesgo", "Saldo anterior"]
    entradas = [f"Entrada día {d}" for d in dias_entrada] + ["Total entradas", "T. stock"]
    salidas = [str(d) for d in range(1, dias + 1)] + ["Total salidas", "Devoluciones", "Saldo"]
    cab = fijas + lotes + info + entradas + salidas
    ncol = len(cab)

    secciones = ", ".join(s["name"] for s in grid.get("sections", [])) or "—"
    ws.cell(1, 1, f"{APP_NAME} · {lab_name}").font = Font(bold=True, size=12)
    ws.cell(2, 1, "FORMATO KARDEX LABORATORIO CLÍNICO").font = Font(bold=True, size=13)
    ws.cell(2, ncol - 6, f"Código {CODIGO_FORMATO} · Versión {VERSION_FORMATO}").font = Font(size=9)
    ws.cell(3, 1, f"Bacteriólogo(a): {grid['user']['full_name']}").font = Font(bold=True)
    ws.cell(3, 6, f"Mes: {grid['label']}").font = Font(bold=True)
    ws.cell(3, 12, f"Secciones: {secciones}")
    ws.cell(4, 1, "Lotes en poder del bacteriólogo estimados en orden FEFO a partir de sus ingresos. "
                  "Días = días que faltan para el vencimiento (hoy).").font = Font(italic=True, size=8, color="555555")

    # Grupos de columnas (fila 5) y encabezados (fila 6)
    grupos = [("Producto", len(fijas)), ("Lotes en uso", len(lotes)), ("Registro", len(info)),
              ("Entradas", len(entradas)), ("Salidas por día", len(salidas))]
    c = 1
    for titulo, ancho in grupos:
        ws.merge_cells(start_row=5, start_column=c, end_row=5, end_column=c + ancho - 1)
        cell = ws.cell(5, c, titulo)
        cell.font, cell.fill, cell.alignment = Font(bold=True, color="FFFFFF"), _HDR, Alignment(horizontal="center")
        c += ancho
    for i, titulo in enumerate(cab, 1):
        cell = ws.cell(6, i, titulo)
        cell.font, cell.fill = Font(bold=True, color="FFFFFF", size=9), _HDR
        cell.alignment, cell.border = Alignment(horizontal="center", vertical="center", wrap_text=True), _BORDE

    fila, n, tipo_actual = 7, 0, object()
    for r in rows:
        if r.get("product_type") != tipo_actual:
            tipo_actual = r.get("product_type")
            ws.merge_cells(start_row=fila, start_column=1, end_row=fila, end_column=ncol)
            cell = ws.cell(fila, 1, (r.get("product_type_label") or "Sin clasificar").upper())
            cell.font, cell.fill = Font(bold=True), _BLOQUE
            fila += 1
        n += 1
        por_dia = {d["day"]: d for d in r["days"]}
        valores: list = [n, r["product_name"], r.get("brand"), r.get("presentation"), r.get("unit")]
        lts = r.get("lots") or []
        for i in range(3):
            if i < len(lts):
                valores += [lts[i]["lot_number"], lts[i]["expiry_date"], lts[i]["days_to_expiry"]]
            else:
                valores += [None, None, None]
        valores += [r.get("invima_registry"), r.get("risk_class"), _n(r["opening_balance"])]
        valores += [_n(por_dia[d]["ingreso"]) or None for d in dias_entrada]
        valores += [_n(r["total_ingreso"]), _n(r["opening_balance"] + r["total_ingreso"])]
        valores += [_n(por_dia[d]["salida"]) or None for d in range(1, dias + 1)]
        valores += [_n(r["total_salida"]), _n(r["total_devolucion"]) or None, _n(r["closing_balance"])]
        for i, v in enumerate(valores, 1):
            cell = ws.cell(fila, i, v)
            cell.border = _BORDE
            if hasattr(v, "year"):
                cell.number_format = "DD/MM/YYYY"
        for i in range(3):
            if i < len(lts):
                col = len(fijas) + i * 3 + 3
                ws.cell(fila, col).fill = _semaforo(lts[i]["days_to_expiry"])
                if lts[i]["days_to_expiry"] < 0:
                    ws.cell(fila, col).font = Font(color="FFFFFF", bold=True)
        if r["closing_balance"] < 0:
            ws.cell(fila, ncol).fill = _ROJO
        fila += 1

    anchos = {1: 5, 2: 34, 3: 12, 4: 14, 5: 8}
    for i in range(1, ncol + 1):
        ws.column_dimensions[get_column_letter(i)].width = anchos.get(i, 5 if cab[i - 1].isdigit() else 11)
    ws.freeze_panes = "C7"
    ws.sheet_view.zoomScale = 90
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()
