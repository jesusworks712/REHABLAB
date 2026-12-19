"""Orden de compra en Excel para enviar al proveedor (una hoja, lista para imprimir en carta)."""

from datetime import datetime
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

from app.schemas.purchase import OrderDetail
from app.utils.dates import LAB_TZ
from app.utils.excel import APP_NAME, FORMATS, GRAY, PRIMARY, PRIMARY_DARK, TOTAL_FILL, ZEBRA

thin = Side(style="thin", color="CBD5E1")
box = Border(left=thin, right=thin, top=thin, bottom=thin)
QTY = "#,##0.##"
ESTADOS = {
    "borrador": "BORRADOR", "pendiente_aprobacion": "PENDIENTE DE APROBACIÓN", "aprobado": "APROBADO",
    "enviado": "ENVIADO AL PROVEEDOR",
    "parcialmente_recibido": "PARCIALMENTE RECIBIDO", "recibido": "RECIBIDO", "cancelado": "CANCELADO",
}
# Columnas: Ítem, Código, Descripción, Unidad, Cantidad, Precio unitario, Precio total
WIDTHS = [6, 14, 44, 10, 12, 16, 18]


def _local(dt: datetime | None) -> str:
    return dt.astimezone(LAB_TZ).strftime("%d/%m/%Y") if dt else "—"


def build_purchase_order_xlsx(order: OrderDetail, lab_name: str) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = order.order_number
    ncols = len(WIDTHS)
    for i, w in enumerate(WIDTHS, start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    row = 1

    def merged(text: str, font: Font, *, height: float | None = None, align: str = "left", fill: str | None = None) -> None:
        nonlocal row
        cell = ws.cell(row=row, column=1, value=text)
        cell.font = font
        cell.alignment = Alignment(horizontal=align, vertical="center", wrap_text=True)
        if fill:
            cell.fill = PatternFill("solid", fgColor=fill)
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=ncols)
        if height:
            ws.row_dimensions[row].height = height
        row += 1

    def pair(label: str, value: str, col: int, span: int) -> None:
        """Etiqueta en negrita + valor, combinando `span` columnas para el valor."""
        ws.cell(row=row, column=col, value=label).font = Font(bold=True, size=10)
        cell = ws.cell(row=row, column=col + 1, value=value)
        cell.font = Font(size=10)
        cell.alignment = Alignment(vertical="top", wrap_text=True)
        if span > 1:
            ws.merge_cells(start_row=row, start_column=col + 1, end_row=row, end_column=col + span)

    # Encabezado con código de formato de calidad (AD-LAB-FP-25 v2, Resolución 3100/2019)
    # Fila título: col 1 a ncols-1 mergeada; col ncols = código (celda separada, no mergeada)
    title_cell = ws.cell(row=row, column=1, value=f"{APP_NAME} — {lab_name}")
    title_cell.font = Font(size=16, bold=True, color=PRIMARY_DARK)
    title_cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=ncols - 1)
    code_cell = ws.cell(row=row, column=ncols, value="AD-LAB-FP-25 v2")
    code_cell.font = Font(size=8, color=GRAY)
    code_cell.alignment = Alignment(horizontal="right", vertical="center")
    ws.row_dimensions[row].height = 26
    row += 1
    merged("Popayán, Cauca · Colombia", Font(size=9, color=GRAY))
    row += 1
    merged(f"ORDEN DE COMPRA No. {order.order_number}", Font(size=14, bold=True, color="FFFFFF"),
           height=24, align="center", fill=PRIMARY)
    if order.status != "aprobado":
        merged(f"Estado: {ESTADOS[order.status]}", Font(size=10, bold=True, color="B45309"), align="center")
    row += 1

    # Proveedor y fechas (dos columnas)
    s = order.supplier
    datos = [
        (("Proveedor:", s.business_name), ("Fecha del pedido:", _local(order.created_at))),
        (("NIT:", s.nit or "—"), ("Entrega esperada:", order.expected_delivery.strftime("%d/%m/%Y") if order.expected_delivery else "A convenir")),
        (("Contacto:", s.contact_name or "—"), ("Fecha de aprobación:", _local(order.approved_at))),
        (("Teléfono:", s.phone or "—"), ("Código proveedor:", s.code)),
        (("Correo:", s.email or "—"), ("Ciudad:", s.city or "—")),
    ]
    for (l1, v1), (l2, v2) in datos:
        pair(l1, v1, 1, 2)  # A: etiqueta, B–C: valor
        ws.cell(row=row, column=1).alignment = Alignment(vertical="top")
        pair(l2, v2, 5, 2)  # E: etiqueta, F–G: valor
        row += 1
    row += 1

    # Tabla de ítems
    headers = ["Ítem", "Código", "Descripción", "Unidad", "Cantidad", "Precio unitario", "Precio total"]
    for i, h in enumerate(headers, start=1):
        c = ws.cell(row=row, column=i, value=h)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor=PRIMARY)
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = box
    ws.row_dimensions[row].height = 28
    header_row = row
    row += 1
    for n, it in enumerate(order.items, start=1):
        desc = it.product_name + (f" — {it.presentation}" if it.presentation else "")
        if it.notes:
            desc += f"\n{it.notes}"
        values = [n, it.internal_code or it.skylab_code or "", desc, it.unit or "", it.quantity, it.unit_price, it.total_price]
        for i, v in enumerate(values, start=1):
            c = ws.cell(row=row, column=i, value=v)
            c.border = box
            c.alignment = Alignment(vertical="top", wrap_text=i == 3, horizontal="center" if i in (1, 4) else None)
            if i == 5:
                c.number_format = QTY
            elif i in (6, 7):
                c.number_format = FORMATS["money"]
            if n % 2 == 0:
                c.fill = PatternFill("solid", fgColor=ZEBRA)
        row += 1

    # Totales
    iva = f"IVA ({order.tax_rate:g} %)" if order.tax_rate else "IVA (no aplica)"
    for label, value, bold in (("Subtotal", order.subtotal, False), (iva, order.tax, False), ("TOTAL", order.total, True)):
        ws.cell(row=row, column=6, value=label).font = Font(bold=True)
        ws.cell(row=row, column=6).alignment = Alignment(horizontal="right")
        c = ws.cell(row=row, column=7, value=value)
        c.number_format = FORMATS["money"]
        c.font = Font(bold=bold, size=12 if bold else 11)
        c.border = box
        if bold:
            c.fill = PatternFill("solid", fgColor=TOTAL_FILL)
            ws.cell(row=row, column=6).fill = PatternFill("solid", fgColor=TOTAL_FILL)
        row += 1
    row += 1

    # Notas
    merged("Notas del pedido", Font(bold=True, size=10))
    merged(order.notes or "Sin observaciones.", Font(size=10), height=max(18, 15 * (1 + len(order.notes or "") // 95)))
    merged("Recepción técnica: verificar cantidad, número de lote, fecha de vencimiento, registro INVIMA, "
           "temperatura de llegada (reactivos refrigerados), estado del empaque y certificado de análisis. "
           "Facturar a nombre de " + lab_name + ".",
           Font(size=9, italic=True, color=GRAY), height=36)
    row += 3

    # Firmas: Solicitado (bacteriólogo/Jair) — Aprobado (coordinación) — Revisado (calidad/administración)
    firma_top = Side(style="thin", color="334155")
    firmas = [
        (1, 2, "Solicitado por", order.requested_by_name),
        (3, 5, "Aprobado por", order.approved_by_name),
        (6, 7, "Revisado por", None),
    ]
    for col_ini, col_fin, titulo, nombre in firmas:
        for c in range(col_ini, col_fin + 1):
            ws.cell(row=row, column=c).border = Border(top=firma_top)
        ws.merge_cells(start_row=row, start_column=col_ini, end_row=row, end_column=col_fin)
        ws.cell(row=row, column=col_ini, value=nombre or "").alignment = Alignment(horizontal="center")
        ws.merge_cells(start_row=row + 1, start_column=col_ini, end_row=row + 1, end_column=col_fin)
        cell = ws.cell(row=row + 1, column=col_ini, value=titulo)
        cell.font = Font(size=9, color=GRAY)
        cell.alignment = Alignment(horizontal="center")
    row += 3
    generado = datetime.now(LAB_TZ).strftime("%d/%m/%Y %H:%M")
    merged(f"Generado por {APP_NAME} el {generado} (hora de Colombia).", Font(size=8, color=GRAY))

    # Impresión
    ws.print_title_rows = f"{header_row}:{header_row}"
    ws.page_setup.orientation = "portrait"
    ws.page_setup.paperSize = ws.PAPERSIZE_LETTER
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins.left = ws.page_margins.right = 0.5
    ws.oddFooter.left.text = f"{APP_NAME} — {lab_name}"
    ws.oddFooter.center.text = f"Orden de compra {order.order_number}"
    ws.oddFooter.right.text = "Página &P de &N"
    ws.sheet_view.showGridLines = False

    wb.properties.creator = APP_NAME
    wb.properties.title = f"Orden de compra {order.order_number}"
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()