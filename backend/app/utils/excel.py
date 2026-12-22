"""Generador de reportes Excel con formato profesional (openpyxl).

Cada hoja: encabezado del laboratorio, título, fecha de generación y filtros;
tabla con encabezado de color, filas alternadas, formatos de moneda/fecha,
subtotales por grupo, total general, resumen y notas. Lista para imprimir.

Los formatos de número usan separadores de la configuración regional de quien
abre el archivo: en Excel en español (Colombia) los pesos se ven como $1.250.000.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime
from io import BytesIO
from typing import Any, Literal

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

from app.utils.dates import LAB_TZ

Kind = Literal["text", "int", "qty", "money", "date", "datetime", "pct"]

FORMATS: dict[Kind, str] = {
    "int": "#,##0",
    "qty": "#,##0.00",
    "money": '"$"#,##0;[Red]-"$"#,##0',
    "date": "DD/MM/YYYY",
    "datetime": "DD/MM/YYYY HH:MM",
    "pct": "0.0%;[Red]-0.0%",
}

PRIMARY = "1D6EF1"
PRIMARY_DARK = "1847B4"
ZEBRA = "F3F7FD"
GROUP_FILL = "E3EDFC"
TOTAL_FILL = "D9E6FB"
GRAY = "64748B"

# Nombre visible del sistema (los nombres técnicos —vitalab_db, usuario vitalab— no cambian)
APP_NAME = "RehabLab"

thin = Side(style="thin", color="CBD5E1")
medium = Side(style="medium", color=PRIMARY_DARK)


@dataclass
class Col:
    header: str
    key: str
    kind: Kind = "text"
    width: float | None = None
    # Sumar en subtotales y total general
    total: bool = False
    # Para porcentajes/promedios en totales: (numerador, denominador) sobre columnas sumadas
    ratio: tuple[str, str] | None = None


@dataclass
class Sheet:
    name: str
    columns: list[Col]
    rows: list[dict[str, Any]]
    group_by: str | None = None  # clave de fila para agrupar con subtotales
    group_label: Callable[[Any], str] = str
    summary: list[tuple[str, Any, Kind]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    empty_message: str = "No hay datos para los filtros seleccionados."


@dataclass
class Report:
    title: str
    filename: str
    sheets: list[Sheet]
    filters: list[str] = field(default_factory=list)


_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _sanitize_text(value: str) -> str:
    """Neutraliza inyección de fórmulas en celdas de texto."""
    if value and value[0] in _FORMULA_PREFIXES:
        return "'" + value
    return value


def _excel_value(value: Any, kind: Kind) -> Any:
    """Convierte al tipo que Excel entiende; fechas-hora a hora local sin zona."""
    if value is None:
        return None
    if kind == "datetime" and isinstance(value, datetime):
        return value.astimezone(LAB_TZ).replace(tzinfo=None) if value.tzinfo else value
    if kind == "date" and isinstance(value, datetime):
        return value.date()
    if kind == "pct":
        return float(value) / 100  # se guarda 40.0 → 40 %
    if kind in ("int", "qty", "money"):
        return float(value) if kind != "int" else int(value)
    if isinstance(value, str):
        return _sanitize_text(value)
    return value


def _sumas(rows: list[dict], columns: list[Col]) -> dict[str, float]:
    sums = {c.key: sum(float(r.get(c.key) or 0) for r in rows) for c in columns if c.total}
    for c in columns:
        if c.ratio:
            num, den = sums.get(c.ratio[0], 0), sums.get(c.ratio[1], 0)
            # pct se guarda ×100 para que _excel_value lo divida
            sums[c.key] = (num / den * (100 if c.kind == "pct" else 1)) if den else None
    return sums


class _Writer:
    def __init__(self, ws: Worksheet, ncols: int):
        self.ws = ws
        self.ncols = ncols
        self.row = 1

    def merged(self, text: str, font: Font, height: float | None = None) -> None:
        cell = self.ws.cell(row=self.row, column=1, value=text)
        cell.font = font
        cell.alignment = Alignment(vertical="center", wrap_text=False)
        if self.ncols > 1:
            self.ws.merge_cells(start_row=self.row, start_column=1, end_row=self.row, end_column=self.ncols)
        if height:
            self.ws.row_dimensions[self.row].height = height
        self.row += 1

    def data_row(self, values: list[Any], columns: list[Col], *, fill: str | None = None, bold: bool = False,
                 top: Side | None = None) -> None:
        for i, (value, col) in enumerate(zip(values, columns), start=1):
            cell = self.ws.cell(row=self.row, column=i, value=_excel_value(value, col.kind))
            if col.kind in FORMATS:
                cell.number_format = FORMATS[col.kind]
                cell.alignment = Alignment(horizontal="right", vertical="top")
            else:
                cell.alignment = Alignment(vertical="top", wrap_text=True)
            cell.border = Border(bottom=thin, top=top or Side())
            if fill:
                cell.fill = PatternFill("solid", fgColor=fill)
            if bold:
                cell.font = Font(bold=True)
        self.row += 1


def _write_sheet(ws: Worksheet, report: Report, sheet: Sheet, lab_name: str, generated: datetime) -> None:
    cols = sheet.columns
    w = _Writer(ws, len(cols))

    # Encabezado
    w.merged(f"{APP_NAME} — {lab_name}", Font(size=16, bold=True, color=PRIMARY_DARK), height=24)
    w.merged("Sistema de gestión de laboratorio clínico", Font(size=9, color=GRAY))
    w.merged(report.title if len(report.sheets) == 1 else f"{report.title} — {sheet.name}", Font(size=13, bold=True), height=20)
    w.merged(f"Generado el {generated.strftime('%d/%m/%Y %H:%M')} (hora de Colombia)", Font(size=9, color=GRAY))
    for f in report.filters:
        w.merged(f, Font(size=9, color=GRAY))
    w.row += 1

    # Encabezado de tabla
    header_row = w.row
    for i, col in enumerate(cols, start=1):
        cell = ws.cell(row=header_row, column=i, value=col.header)
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor=PRIMARY)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = Border(left=thin, right=thin, top=thin, bottom=thin)
    ws.row_dimensions[header_row].height = 30
    w.row += 1
    first_data = w.row

    if not sheet.rows:
        w.merged(sheet.empty_message, Font(italic=True, color=GRAY))
    else:
        def emit(rows: list[dict]) -> None:
            for n, r in enumerate(rows):
                w.data_row([r.get(c.key) for c in cols], cols, fill=ZEBRA if n % 2 else None)

        if sheet.group_by:
            grupos: dict[Any, list[dict]] = {}
            for r in sheet.rows:
                grupos.setdefault(r.get(sheet.group_by), []).append(r)
            for key, rows in grupos.items():
                label = sheet.group_label(key) if key is not None else "Sin asignar"
                cell = ws.cell(row=w.row, column=1, value=label)
                cell.font = Font(bold=True, color=PRIMARY_DARK)
                for i in range(1, len(cols) + 1):
                    ws.cell(row=w.row, column=i).fill = PatternFill("solid", fgColor=GROUP_FILL)
                w.row += 1
                emit(rows)
                if any(c.total or c.ratio for c in cols):
                    sums = _sumas(rows, cols)
                    values = [sums.get(c.key) if (c.total or c.ratio) else None for c in cols]
                    values[0] = f"Subtotal {label}"
                    w.data_row(values, [Col("", "", "text")] + cols[1:], bold=True)
        else:
            emit(sheet.rows)

        if any(c.total or c.ratio for c in cols):
            sums = _sumas(sheet.rows, cols)
            values = [sums.get(c.key) if (c.total or c.ratio) else None for c in cols]
            values[0] = "TOTAL"
            w.data_row(values, [Col("", "", "text")] + cols[1:], fill=TOTAL_FILL, bold=True, top=medium)

    last_data = w.row - 1

    # Resumen y notas
    if sheet.summary:
        w.row += 1
        for label, value, kind in sheet.summary:
            ws.cell(row=w.row, column=1, value=label).font = Font(bold=True)
            cell = ws.cell(row=w.row, column=2, value=_excel_value(value, kind))
            if kind in FORMATS:
                cell.number_format = FORMATS[kind]
            cell.alignment = Alignment(horizontal="left")
            w.row += 1
    if sheet.notes:
        w.row += 1
        for note in sheet.notes:
            w.merged(note, Font(size=9, italic=True, color=GRAY))

    # Anchos de columna: el indicado o según el contenido (máx. 50)
    for i, col in enumerate(cols, start=1):
        if col.width:
            width = col.width
        else:
            sample = [len(col.header)] + [len(str(r.get(col.key) or "")) for r in sheet.rows[:300]]
            width = min(50, max(10, max(sample) + 2)) if col.kind == "text" else max(12, len(col.header) + 2)
        ws.column_dimensions[get_column_letter(i)].width = width

    # Navegación e impresión
    ws.freeze_panes = ws.cell(row=first_data, column=1)
    if sheet.rows and not sheet.group_by:
        ws.auto_filter.ref = f"A{header_row}:{get_column_letter(len(cols))}{last_data}"
    ws.print_title_rows = f"{header_row}:{header_row}"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_LETTER
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins.left = ws.page_margins.right = 0.4
    ws.oddFooter.left.text = f"{APP_NAME} — {lab_name}"
    ws.oddFooter.center.text = report.title
    ws.oddFooter.right.text = "Página &P de &N"
    ws.sheet_view.showGridLines = False


def build_xlsx(report: Report, lab_name: str) -> bytes:
    generated = datetime.now(LAB_TZ)
    wb = Workbook()
    wb.remove(wb.active)
    for sheet in report.sheets:
        ws = wb.create_sheet(title=sheet.name[:31])
        _write_sheet(ws, report, sheet, lab_name, generated)
    wb.properties.creator = APP_NAME
    wb.properties.title = report.title
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def as_date(value: date | datetime | None) -> date | None:
    return value.date() if isinstance(value, datetime) else value
