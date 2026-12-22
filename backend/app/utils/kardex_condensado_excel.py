"""Kardex Condensado por sección — formato para la parte contable.

Una hoja por sección del laboratorio con todos sus productos, mostrando
el saldo anterior, las entradas y salidas diarias del mes y el saldo final.
Se genera sumando los registros de Kardex de todos los bacteriólogos de la sección.
"""

from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from app.utils.excel import APP_NAME

CODIGO_FORMATO = "AD-LAB-FOK-01"

_THIN = Side(style="thin", color="B7C0CC")
_BORDE = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)
_HDR = PatternFill("solid", fgColor="1E3A5F")
_SUBHDR = PatternFill("solid", fgColor="2D5F9A")
_VERDE = PatternFill("solid", fgColor="C6EFCE")
_AMARILLO = PatternFill("solid", fgColor="FFEB9C")
_ROJO = PatternFill("solid", fgColor="FFC7CE")
_VENCIDO = PatternFill("solid", fgColor="C00000")

# 14 columnas fijas de producto
_FIJO_HEADERS = [
    "No.", "Nombre Reactivo/Insumo", "Tipo Insumo", "Marca", "Serie",
    "Presentación", "Reg. INVIMA", "Clasif. Riesgo",
    "Vida Útil", "Fabricante", "Lote", "F. Vencimiento", "Proveedor", "S",
]
_N_FIJO = len(_FIJO_HEADERS)  # 14


def _semaforo(dias: int | None) -> PatternFill | None:
    if dias is None:
        return None
    if dias < 0:
        return _VENCIDO
    if dias < 180:
        return _ROJO
    return _AMARILLO if dias <= 365 else _VERDE


def _n(v: float) -> float | int:
    return int(v) if float(v).is_integer() else round(v, 2)


def _hdr(ws, row: int, col: int, text: str, fill: PatternFill = None,
         bold=True, size=9, h_align="center", wrap=False, color="FFFFFF") -> None:
    """Escribe siempre en la celda ancla (no en MergedCell)."""
    c = ws.cell(row, col)
    c.value = text
    c.font = Font(bold=bold, size=size, color=color)
    if fill:
        c.fill = fill
    c.alignment = Alignment(horizontal=h_align, vertical="center", wrap_text=wrap)
    c.border = _BORDE


def _dat(ws, row: int, col: int, value, fill=None, bold=False, h_align="center") -> None:
    c = ws.cell(row, col)
    c.value = value
    c.border = _BORDE
    if fill:
        c.fill = fill
    if bold:
        c.font = Font(bold=True)
    c.alignment = Alignment(horizontal=h_align, vertical="center")
    if hasattr(value, "year"):
        c.number_format = "DD/MM/YYYY"


def _merge(ws, r1, c1, r2, c2) -> None:
    ws.merge_cells(start_row=r1, start_column=c1, end_row=r2, end_column=c2)


def _construir_hoja(wb: Workbook, seccion: str, productos: list[dict],
                    year: int, month: int, lab_name: str, mes_label: str) -> None:
    ws = wb.create_sheet(title=seccion[:31])

    # Layout de columnas:
    # 1-14: datos fijos | 15: saldo ant | 16-46: entradas 1-31 | 47: tot ent
    # 48-78: salidas 1-31 | 79: tot sal | 80: saldo final
    C_SALDO_ANT = _N_FIJO + 1       # 15
    C_ENT_INI = C_SALDO_ANT + 1     # 16
    C_ENT_FIN = C_ENT_INI + 30      # 46
    C_TOT_ENT = C_ENT_FIN + 1       # 47
    C_SAL_INI = C_TOT_ENT + 1       # 48
    C_SAL_FIN = C_SAL_INI + 30      # 78
    C_TOT_SAL = C_SAL_FIN + 1       # 79
    C_SALDO = C_TOT_SAL + 1         # 80
    NCOL = C_SALDO                  # 80

    # ── Fila 1: título general ────────────────────────────────────────────────
    _merge(ws, 1, 1, 1, NCOL)
    _hdr(ws, 1, 1, f"KARDEX LABORATORIO CLÍNICO · {lab_name}  ·  {mes_label}",
         _HDR, size=12, h_align="center")
    ws.row_dimensions[1].height = 20

    # ── Fila 2: sección + código ──────────────────────────────────────────────
    _merge(ws, 2, 1, 2, _N_FIJO)
    ws.cell(2, 1).value = f"SECCIÓN: {seccion.upper()}"
    ws.cell(2, 1).font = Font(bold=True)
    ws.cell(2, 1).alignment = Alignment(horizontal="left", vertical="center")

    _merge(ws, 2, NCOL - 5, 2, NCOL)
    ws.cell(2, NCOL - 5).value = f"Código {CODIGO_FORMATO}"
    ws.cell(2, NCOL - 5).font = Font(size=8, color="666666")
    ws.cell(2, NCOL - 5).alignment = Alignment(horizontal="right", vertical="center")

    # ── Fila 3: nota ─────────────────────────────────────────────────────────
    _merge(ws, 3, 1, 3, NCOL)
    ws.cell(3, 1).value = (
        "Kardex condensado por sección. Suma de todos los bacteriólogos. "
        "No mueve inventario; para conciliación consulte el Kardex específico."
    )
    ws.cell(3, 1).font = Font(italic=True, size=8, color="666666")
    ws.cell(3, 1).alignment = Alignment(horizontal="left", vertical="center")

    # ── Fila 4: bloques de columnas ───────────────────────────────────────────
    _merge(ws, 4, 1, 4, _N_FIJO)
    _hdr(ws, 4, 1, "DATOS DEL PRODUCTO", _HDR, h_align="center")

    _hdr(ws, 4, C_SALDO_ANT, "SALDO\nANTERIOR", _SUBHDR, wrap=True)

    _merge(ws, 4, C_ENT_INI, 4, C_TOT_ENT)
    _hdr(ws, 4, C_ENT_INI, f"ENTRADAS — {mes_label}", _HDR, h_align="center")

    _merge(ws, 4, C_SAL_INI, 4, C_TOT_SAL)
    _hdr(ws, 4, C_SAL_INI, f"SALIDAS — {mes_label}", _HDR, h_align="center")

    _hdr(ws, 4, C_SALDO, "SALDO\nFINAL", _SUBHDR, wrap=True)
    ws.row_dimensions[4].height = 28

    # ── Fila 5: encabezados de columna individuales ───────────────────────────
    for i, titulo in enumerate(_FIJO_HEADERS, 1):
        _hdr(ws, 5, i, titulo, _HDR, size=8, wrap=True)

    _hdr(ws, 5, C_SALDO_ANT, "Saldo\nAnt.", _SUBHDR, size=8, wrap=True)

    for d in range(1, 32):
        _hdr(ws, 5, C_ENT_INI + d - 1, str(d), _HDR, size=8)
    _hdr(ws, 5, C_TOT_ENT, "Total\nEnt.", _SUBHDR, size=8, wrap=True)

    for d in range(1, 32):
        _hdr(ws, 5, C_SAL_INI + d - 1, str(d), _HDR, size=8)
    _hdr(ws, 5, C_TOT_SAL, "Total\nSal.", _SUBHDR, size=8, wrap=True)

    _hdr(ws, 5, C_SALDO, "Saldo\nFinal", _SUBHDR, size=8, wrap=True)
    ws.row_dimensions[5].height = 24

    # ── Filas de datos ────────────────────────────────────────────────────────
    for n, prod in enumerate(productos, 1):
        fila = n + 5
        dias_q = prod.get("dias") or {}
        s_ant = _n(prod.get("opening_balance", 0))
        t_ing = _n(prod.get("total_ingreso", 0))
        t_sal = _n(prod.get("total_salida", 0))
        s_fin = _n(prod.get("closing_balance", 0))
        dias_venc = prod.get("days_to_expiry")
        fill_sem = _semaforo(dias_venc)

        vals_fijo = [
            n,
            prod.get("product_name", ""),
            prod.get("product_type_label", ""),
            prod.get("brand", "") or "",
            "",                              # serie
            prod.get("presentation", "") or "",
            prod.get("invima_registry", "") or "",
            prod.get("risk_class", "") or "",
            "",                              # vida útil
            prod.get("brand", "") or "",     # fabricante ≈ marca
            prod.get("lot_number", "") or "",
            prod.get("expiry_date"),
            prod.get("supplier_name", "") or "",
            "",                              # semáforo (celda coloreada)
        ]
        for col_i, val in enumerate(vals_fijo, 1):
            align = "left" if col_i == 2 else "center"
            _dat(ws, fila, col_i, val, h_align=align)

        # Semáforo: colorear la última columna fija
        if fill_sem:
            ws.cell(fila, _N_FIJO).fill = fill_sem
            if dias_venc is not None and dias_venc < 0:
                ws.cell(fila, _N_FIJO).font = Font(color="FFFFFF", bold=True)

        # Saldo anterior
        _dat(ws, fila, C_SALDO_ANT, s_ant, bold=bool(s_ant))

        # Entradas diarias 1-31
        for d in range(1, 32):
            v = _n(dias_q.get(d, {}).get("ingreso", 0))
            _dat(ws, fila, C_ENT_INI + d - 1, v if v else None)

        # Total entradas
        _dat(ws, fila, C_TOT_ENT, t_ing, bold=True)

        # Salidas diarias 1-31
        for d in range(1, 32):
            v = _n(dias_q.get(d, {}).get("salida", 0))
            _dat(ws, fila, C_SAL_INI + d - 1, v if v else None)

        # Total salidas
        _dat(ws, fila, C_TOT_SAL, t_sal, bold=True)

        # Saldo final
        _dat(ws, fila, C_SALDO, s_fin, fill=_ROJO if s_fin < 0 else None, bold=True)

    # ── Anchos de columna ─────────────────────────────────────────────────────
    anchos = {1: 4, 2: 32, 3: 13, 4: 11, 5: 7, 6: 13, 7: 13, 8: 9,
              9: 7, 10: 11, 11: 10, 12: 10, 13: 11, 14: 3}
    for col_i in range(1, NCOL + 1):
        letter = get_column_letter(col_i)
        if col_i in anchos:
            ws.column_dimensions[letter].width = anchos[col_i]
        elif col_i in (C_SALDO_ANT, C_TOT_ENT, C_TOT_SAL, C_SALDO):
            ws.column_dimensions[letter].width = 7
        else:
            ws.column_dimensions[letter].width = 4  # días (1-31)

    ws.freeze_panes = "O6"
    ws.sheet_view.zoomScale = 85
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True


def construir(secciones: list[dict], year: int, month: int, dias: int,
              lab_name: str, mes_label: str) -> bytes:
    """Genera el Excel del Kardex Condensado.

    ``secciones``: lista de ``{name, productos: [{product_name, dias, ...}]}``.
    """
    wb = Workbook()
    wb.remove(wb.active)  # quita la hoja vacía por defecto

    for sec in secciones:
        _construir_hoja(wb, sec["name"], sec["productos"], year, month, lab_name, mes_label)

    # Hoja índice
    ws_idx = wb.create_sheet(title="Índice", index=0)
    ws_idx.cell(1, 1).value = f"KARDEX CONDENSADO — {mes_label}"
    ws_idx.cell(1, 1).font = Font(bold=True, size=13)
    ws_idx.cell(2, 1).value = lab_name
    ws_idx.cell(2, 1).font = Font(italic=True, size=10)
    ws_idx.cell(4, 1).value = "Sección"
    ws_idx.cell(4, 1).font = Font(bold=True)
    ws_idx.cell(4, 2).value = "Productos"
    ws_idx.cell(4, 2).font = Font(bold=True)
    for i, sec in enumerate(secciones, 5):
        ws_idx.cell(i, 1).value = sec["name"]
        ws_idx.cell(i, 2).value = len(sec["productos"])
    ws_idx.column_dimensions["A"].width = 30
    ws_idx.column_dimensions["B"].width = 12

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()
