"""Kardex Condensado por sección — formato para la parte contable.

Una hoja por sección del laboratorio con todos sus productos, mostrando
el saldo anterior, las entradas y salidas diarias del mes y el saldo final.
Se genera sumando los registros de Kardex de todos los bacteriólogos de la sección.

Código del formato: AD-LAB-FOK-01 (mismo que el Específico, versión condensada).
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

# Columnas fijas de producto (antes del saldo)
_FIJO = [
    "No.", "Nombre Reactivo/Insumo", "Tipo Insumo", "Marca", "Serie (si aplica)",
    "Presentación Comercial", "Reg. INVIMA", "Clasificación Riesgo",
    "Vida Útil", "Fabricante", "Lote", "F. Vencimiento", "Proveedor", "S",
]
_N_FIJO = len(_FIJO)   # 14 columnas fijas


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


def _hdr_cell(ws, row: int, col: int, text: str, fill: PatternFill, bold=True, size=9,
              h_align="center", wrap=False, color="FFFFFF") -> None:
    c = ws.cell(row, col, text)
    c.font = Font(bold=bold, size=size, color=color)
    c.fill = fill
    c.alignment = Alignment(horizontal=h_align, vertical="center", wrap_text=wrap)
    c.border = _BORDE


def _celda(ws, row: int, col: int, value, fill=None, bold=False, fmt=None, h_align="center") -> None:
    c = ws.cell(row, col, value)
    c.border = _BORDE
    if fill:
        c.fill = fill
    if bold:
        c.font = Font(bold=True)
    if fmt:
        c.number_format = fmt
    if h_align:
        c.alignment = Alignment(horizontal=h_align, vertical="center")
    if hasattr(value, "year"):
        c.number_format = "DD/MM/YYYY"


def _construir_hoja(wb: Workbook, seccion: str, productos: list[dict], year: int, month: int,
                    dias: int, lab_name: str, mes_label: str) -> None:
    nombre_hoja = seccion[:31]
    ws = wb.create_sheet(title=nombre_hoja)

    # ---- Columnas totales ----
    # fijas: 14, saldo_ant: 1, entradas 1-31: 31, total_ent: 1, salidas 1-31: 31, total_sal: 1, saldo: 1 = 80
    ncol = _N_FIJO + 1 + 31 + 1 + 31 + 1 + 1  # = 80

    col_saldo_ant = _N_FIJO + 1          # 15
    col_ent_ini = col_saldo_ant + 1      # 16
    col_ent_fin = col_ent_ini + 30       # 46  (días 1–31)
    col_tot_ent = col_ent_fin + 1        # 47
    col_sal_ini = col_tot_ent + 1        # 48
    col_sal_fin = col_sal_ini + 30       # 78
    col_tot_sal = col_sal_fin + 1        # 79
    col_saldo = col_tot_sal + 1          # 80

    # ---- Fila 1: Encabezado general ----
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=ncol)
    c = ws.cell(1, 1, f"KARDEX LABORATORIO CLÍNICO · {lab_name}")
    c.font = Font(bold=True, size=12, color="FFFFFF")
    c.fill = _HDR
    c.alignment = Alignment(horizontal="center", vertical="center")

    # ---- Fila 2: Sección y mes ----
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=6)
    ws.cell(2, 1, f"SECCIÓN: {seccion.upper()}").font = Font(bold=True)

    ws.merge_cells(start_row=2, start_column=7, end_row=2, end_column=12)
    ws.cell(2, 7, f"MES / AÑO:  {mes_label}").font = Font(bold=True)

    ws.merge_cells(start_row=2, start_column=ncol - 5, end_row=2, end_column=ncol)
    ws.cell(2, ncol - 5, f"Código {CODIGO_FORMATO}").font = Font(size=8, color="666666")

    # ---- Fila 3: nota ----
    ws.merge_cells(start_row=3, start_column=1, end_row=3, end_column=ncol)
    c = ws.cell(3, 1,
                "Kardex condensado por sección. Suma de registros de todos los bacteriólogos. "
                "No mueve inventario; para conciliación consulte el Kardex específico.")
    c.font = Font(italic=True, size=8, color="666666")

    # ---- Fila 4: bloques de columnas ----
    _hdr_cell(ws, 4, 1, "DATOS DEL PRODUCTO", _HDR, h_align="center")
    ws.merge_cells(start_row=4, start_column=1, end_row=4, end_column=_N_FIJO)

    _hdr_cell(ws, 4, col_saldo_ant, "SALDO\nANT.", _SUBHDR, wrap=True)
    ws.merge_cells(start_row=4, start_column=col_saldo_ant, end_row=5, end_column=col_saldo_ant)

    _hdr_cell(ws, 4, col_ent_ini, f"ENTRADAS  —  {mes_label}", _HDR, h_align="center")
    ws.merge_cells(start_row=4, start_column=col_ent_ini, end_row=4, end_column=col_tot_ent)

    _hdr_cell(ws, 4, col_sal_ini, f"SALIDAS  —  {mes_label}", _HDR, h_align="center")
    ws.merge_cells(start_row=4, start_column=col_sal_ini, end_row=4, end_column=col_tot_sal)

    _hdr_cell(ws, 4, col_saldo, "SALDO\nFINAL", _SUBHDR, wrap=True)
    ws.merge_cells(start_row=4, start_column=col_saldo, end_row=5, end_column=col_saldo)

    # ---- Fila 5: encabezados de columna ----
    for i, titulo in enumerate(_FIJO, 1):
        _hdr_cell(ws, 5, i, titulo, _HDR, size=8, wrap=True)
    ws.merge_cells(start_row=4, start_column=1, end_row=5, end_column=_N_FIJO)
    # (re-escribe el merge de fila 4 para que las celdas queden combinadas verticalmente)
    for i, titulo in enumerate(_FIJO, 1):
        ws.merge_cells(start_row=4, start_column=i, end_row=5, end_column=i)
        _hdr_cell(ws, 4, i, titulo, _HDR, size=8, wrap=True)

    for d in range(1, 32):
        _hdr_cell(ws, 5, col_ent_ini + d - 1, str(d), _HDR, size=8)
    _hdr_cell(ws, 5, col_tot_ent, "TOTAL\nENT.", _SUBHDR, wrap=True)
    for d in range(1, 32):
        _hdr_cell(ws, 5, col_sal_ini + d - 1, str(d), _HDR, size=8)
    _hdr_cell(ws, 5, col_tot_sal, "TOTAL\nSAL.", _SUBHDR, wrap=True)

    ws.row_dimensions[4].height = 30
    ws.row_dimensions[5].height = 25

    # ---- Filas de datos ----
    for n, prod in enumerate(productos, 1):
        fila = n + 5  # empieza en la fila 6
        dias_q = prod["dias"]   # dict {1: {ingreso, salida}, ..., 31: ...}
        saldo_ant = _n(prod["opening_balance"])
        total_ent = _n(prod["total_ingreso"])
        total_sal = _n(prod["total_salida"])
        saldo_fin = _n(prod["closing_balance"])
        dias_venc = prod.get("days_to_expiry")
        fill_sem = _semaforo(dias_venc)

        vals_fijo = [
            n,
            prod["product_name"],
            prod.get("product_type_label") or "",
            prod.get("brand") or "",
            "",  # serie
            prod.get("presentation") or "",
            prod.get("invima_registry") or "",
            prod.get("risk_class") or "",
            "",  # vida útil
            prod.get("brand") or "",  # fabricante ≈ marca
            prod.get("lot_number") or "",
            prod.get("expiry_date"),
            prod.get("supplier_name") or "",
            "",  # semáforo (cell coloreada)
        ]
        for col_i, val in enumerate(vals_fijo, 1):
            align = "left" if col_i == 2 else "center"
            _celda(ws, fila, col_i, val, h_align=align)
        # Semáforo: colorear la última columna fija
        if fill_sem:
            ws.cell(fila, _N_FIJO).fill = fill_sem
            if dias_venc is not None and dias_venc < 0:
                ws.cell(fila, _N_FIJO).font = Font(color="FFFFFF", bold=True)

        # Saldo anterior
        _celda(ws, fila, col_saldo_ant, saldo_ant, bold=bool(saldo_ant))

        # Entradas diarias
        for d in range(1, 32):
            v = _n(dias_q.get(d, {}).get("ingreso", 0))
            _celda(ws, fila, col_ent_ini + d - 1, v if v else None)

        # Total entradas
        _celda(ws, fila, col_tot_ent, total_ent, bold=True)

        # Salidas diarias
        for d in range(1, 32):
            v = _n(dias_q.get(d, {}).get("salida", 0))
            _celda(ws, fila, col_sal_ini + d - 1, v if v else None)

        # Total salidas
        _celda(ws, fila, col_tot_sal, total_sal, bold=True)

        # Saldo final
        fill_sal = _ROJO if saldo_fin < 0 else None
        _celda(ws, fila, col_saldo, saldo_fin, fill=fill_sal, bold=True)

    # ---- Anchos de columna ----
    anchos = {1: 4, 2: 32, 3: 14, 4: 12, 5: 8, 6: 14, 7: 14, 8: 10, 9: 8, 10: 12,
              11: 10, 12: 11, 13: 12, 14: 4}
    for col_i in range(1, ncol + 1):
        letter = get_column_letter(col_i)
        if col_i in anchos:
            ws.column_dimensions[letter].width = anchos[col_i]
        elif col_i == col_saldo_ant:
            ws.column_dimensions[letter].width = 7
        elif col_i == col_tot_ent or col_i == col_tot_sal:
            ws.column_dimensions[letter].width = 7
        elif col_i == col_saldo:
            ws.column_dimensions[letter].width = 7
        else:
            ws.column_dimensions[letter].width = 4  # días

    ws.freeze_panes = "O6"
    ws.sheet_view.zoomScale = 85
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.row_dimensions[1].height = 20


def construir(secciones: list[dict], year: int, month: int, dias: int,
              lab_name: str, mes_label: str) -> bytes:
    """Genera el Excel del Kardex Condensado.

    ``secciones`` es una lista de dicts ``{name, productos: [{product_name, dias, ...}]}``.
    """
    wb = Workbook()
    wb.remove(wb.active)   # quita la hoja vacía por defecto

    for sec in secciones:
        _construir_hoja(wb, sec["name"], sec["productos"], year, month, dias, lab_name, mes_label)

    # Hoja resumen con índice de secciones
    ws_idx = wb.create_sheet(title="Índice", index=0)
    ws_idx.cell(1, 1, f"KARDEX CONDENSADO — {mes_label}").font = Font(bold=True, size=13)
    ws_idx.cell(2, 1, lab_name).font = Font(italic=True, size=10)
    ws_idx.cell(4, 1, "Sección").font = Font(bold=True)
    ws_idx.cell(4, 2, "Productos").font = Font(bold=True)
    for i, sec in enumerate(secciones, 5):
        ws_idx.cell(i, 1, sec["name"])
        ws_idx.cell(i, 2, len(sec["productos"]))
    ws_idx.column_dimensions["A"].width = 30
    ws_idx.column_dimensions["B"].width = 12

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()
