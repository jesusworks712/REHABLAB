"""Orden de compra en PDF usando reportlab (mismo contenido que el Excel, formato para imprimir/enviar)."""

from datetime import datetime
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import (
    HRFlowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.schemas.purchase import OrderDetail
from app.utils.dates import LAB_TZ

# Paleta del diseño
PRIMARY = colors.HexColor("#1e3a5f")
ACCENT = colors.HexColor("#338dfc")
LIGHT_BG = colors.HexColor("#f0f2f5")
GRAY = colors.HexColor("#64748b")
WHITE = colors.white
BLACK = colors.HexColor("#0f172a")
ZEBRA = colors.HexColor("#f8fafc")
TOTAL_BG = colors.HexColor("#e0f0ff")

ESTADOS = {
    "borrador": "BORRADOR",
    "pendiente_aprobacion": "PENDIENTE DE APROBACIÓN",
    "aprobado": "APROBADO",
    "enviado": "ENVIADO AL PROVEEDOR",
    "parcialmente_recibido": "PARCIALMENTE RECIBIDO",
    "recibido": "RECIBIDO",
    "cancelado": "CANCELADO",
}


def _local(dt: datetime | None) -> str:
    return dt.astimezone(LAB_TZ).strftime("%d/%m/%Y") if dt else "—"


def _cop(v: float) -> str:
    return "$ " + f"{v:,.0f}".replace(",", ".")


def _qty(v: float) -> str:
    s = f"{v:,.2f}".rstrip("0").rstrip(".")
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def build_purchase_order_pdf(order: OrderDetail, lab_name: str) -> bytes:
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=LETTER,
        leftMargin=1.8 * cm,
        rightMargin=1.8 * cm,
        topMargin=1.5 * cm,
        bottomMargin=1.5 * cm,
        title=f"Orden de compra {order.order_number}",
        author=lab_name,
    )

    styles = getSampleStyleSheet()
    bold = ParagraphStyle("bold", parent=styles["Normal"], fontName="Helvetica-Bold")
    normal = ParagraphStyle("normal", parent=styles["Normal"], fontName="Helvetica", fontSize=9)
    small = ParagraphStyle("small", parent=styles["Normal"], fontName="Helvetica", fontSize=8, textColor=GRAY)
    center = ParagraphStyle("center", parent=normal, alignment=TA_CENTER)
    right = ParagraphStyle("right", parent=normal, alignment=TA_RIGHT)
    h1 = ParagraphStyle("h1", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=15, textColor=PRIMARY)
    h2 = ParagraphStyle("h2", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=11, textColor=WHITE)
    label_st = ParagraphStyle("label", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8, textColor=GRAY)
    value_st = ParagraphStyle("value", parent=styles["Normal"], fontName="Helvetica", fontSize=9, textColor=BLACK)

    story = []

    # ── Encabezado ────────────────────────────────────────────────────────────
    header_data = [[
        Paragraph(f"<b>{lab_name}</b>", h1),
        Paragraph("Popayán, Cauca · Colombia<br/>AD-LAB-FP-25 v2", ParagraphStyle(
            "right_small", parent=small, alignment=TA_RIGHT)),
    ]]
    header_table = Table(header_data, colWidths=["65%", "35%"])
    header_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(header_table)
    story.append(HRFlowable(width="100%", thickness=2, color=PRIMARY, spaceAfter=6))

    # ── Número de pedido ──────────────────────────────────────────────────────
    po_data = [[Paragraph(f"ORDEN DE COMPRA &nbsp; {order.order_number}", h2)]]
    po_table = Table(po_data, colWidths=["100%"])
    po_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), PRIMARY),
        ("TOPPADDING", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("ROUNDEDCORNERS", [4]),
    ]))
    story.append(po_table)

    if order.status != "aprobado":
        story.append(Spacer(1, 4))
        estado_str = ESTADOS.get(order.status, order.status)
        story.append(Paragraph(f"<b>Estado: {estado_str}</b>", ParagraphStyle(
            "estado", parent=styles["Normal"], fontName="Helvetica-Bold",
            fontSize=9, textColor=colors.HexColor("#b45309"), alignment=TA_CENTER)))

    story.append(Spacer(1, 10))

    # ── Datos proveedor y fechas ──────────────────────────────────────────────
    s = order.supplier
    entrega = order.expected_delivery.strftime("%d/%m/%Y") if order.expected_delivery else "A convenir"

    def par(text: str, st=value_st) -> Paragraph:
        return Paragraph(text or "—", st)

    def lbl(text: str) -> Paragraph:
        return Paragraph(text, label_st)

    info_data = [
        [lbl("PROVEEDOR"), par(s.business_name),   lbl("FECHA DEL PEDIDO"), par(_local(order.created_at))],
        [lbl("NIT"),       par(s.nit or "—"),       lbl("ENTREGA ESPERADA"), par(entrega)],
        [lbl("CONTACTO"),  par(s.contact_name or "—"), lbl("FECHA APROBACIÓN"), par(_local(order.approved_at))],
        [lbl("TELÉFONO"),  par(s.phone or "—"),     lbl("CÓD. PROVEEDOR"),   par(s.code)],
        [lbl("CORREO"),    par(s.email or "—"),      lbl("CIUDAD"),           par(s.city or "—")],
    ]
    cw = ["13%", "37%", "15%", "35%"]
    total_w = doc.width
    col_w = [total_w * float(p.strip("%")) / 100 for p in cw]
    info_table = Table(info_data, colWidths=col_w)
    info_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LEFTPADDING", (1, 0), (1, -1), 4),
        ("LEFTPADDING", (3, 0), (3, -1), 4),
    ]))
    story.append(info_table)
    story.append(Spacer(1, 10))

    # ── Tabla de productos ────────────────────────────────────────────────────
    headers = ["#", "Código", "Producto / Presentación", "Unidad", "Cant.", "Precio unit.", "Total"]
    rows = [headers]
    for n, it in enumerate(order.items, 1):
        desc = it.product_name
        if it.presentation:
            desc += f"\n{it.presentation}"
        if it.notes:
            desc += f"\n{it.notes}"
        rows.append([
            str(n),
            it.internal_code or it.skylab_code or "",
            Paragraph(desc.replace("\n", "<br/>"), normal),
            it.unit or "",
            _qty(it.quantity),
            _cop(it.unit_price),
            _cop(it.total_price),
        ])

    # Anchos de columnas de la tabla de productos
    prod_cw = [0.5 * cm, 2.2 * cm, None, 1.4 * cm, 1.4 * cm, 2.5 * cm, 2.5 * cm]
    fixed = sum(w for w in prod_cw if w is not None)
    prod_cw[2] = doc.width - fixed
    prod_table = Table(rows, colWidths=prod_cw, repeatRows=1)

    ts = TableStyle([
        # Encabezado
        ("BACKGROUND", (0, 0), (-1, 0), PRIMARY),
        ("TEXTCOLOR", (0, 0), (-1, 0), WHITE),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 8),
        ("ALIGN", (0, 0), (-1, 0), "CENTER"),
        ("VALIGN", (0, 0), (-1, 0), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 6),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 6),
        # Cuerpo
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), 8),
        ("VALIGN", (0, 1), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 1), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 1), (-1, -1), 4),
        # Alineaciones
        ("ALIGN", (0, 1), (0, -1), "CENTER"),   # #
        ("ALIGN", (4, 1), (6, -1), "RIGHT"),     # Cant, Precio, Total
        # Bordes
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
        ("LINEBELOW", (0, 0), (-1, 0), 1, PRIMARY),
    ])
    # Zebra striping
    for i in range(1, len(rows)):
        if i % 2 == 0:
            ts.add("BACKGROUND", (0, i), (-1, i), ZEBRA)
    prod_table.setStyle(ts)
    story.append(prod_table)
    story.append(Spacer(1, 6))

    # ── Totales ───────────────────────────────────────────────────────────────
    iva_label = f"IVA ({order.tax_rate:g} %)" if order.tax_rate else "IVA (no aplica)"
    totals_data = [
        ["", "Subtotal", _cop(order.subtotal)],
        ["", iva_label, _cop(order.tax)],
        ["", "TOTAL", _cop(order.total)],
    ]
    totals_table = Table(totals_data, colWidths=[doc.width - 7 * cm, 3.5 * cm, 3.5 * cm])
    totals_table.setStyle(TableStyle([
        ("ALIGN", (1, 0), (2, -1), "RIGHT"),
        ("FONTNAME", (0, 0), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("FONTNAME", (1, 2), (2, 2), "Helvetica-Bold"),
        ("FONTSIZE", (1, 2), (2, 2), 11),
        ("BACKGROUND", (1, 2), (2, 2), TOTAL_BG),
        ("LINEABOVE", (1, 0), (2, 0), 0.5, colors.HexColor("#cbd5e1")),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (2, 0), (2, -1), 2),
    ]))
    story.append(totals_table)
    story.append(Spacer(1, 10))

    # ── Notas ─────────────────────────────────────────────────────────────────
    if order.notes:
        story.append(Paragraph("<b>Notas del pedido</b>", bold))
        story.append(Spacer(1, 2))
        story.append(Paragraph(order.notes, normal))
        story.append(Spacer(1, 6))

    story.append(Paragraph(
        f"Recepción técnica: verificar cantidad, número de lote, fecha de vencimiento, registro INVIMA, "
        f"temperatura de llegada (reactivos refrigerados), estado del empaque y certificado de análisis. "
        f"Facturar a nombre de {lab_name}.",
        small,
    ))
    story.append(Spacer(1, 16))

    # ── Firmas ────────────────────────────────────────────────────────────────
    firmas_data = [[
        Paragraph(f"<b>{order.requested_by_name or '—'}</b><br/><font color='#64748b' size='8'>Solicitado por</font>", center),
        Paragraph(f"<b>{order.approved_by_name or '—'}</b><br/><font color='#64748b' size='8'>Aprobado por</font>", center),
        Paragraph("<br/><font color='#64748b' size='8'>Revisado por</font>", center),
    ]]
    firmas_table = Table(firmas_data, colWidths=[doc.width / 3] * 3)
    firmas_table.setStyle(TableStyle([
        ("LINEABOVE", (0, 0), (-1, 0), 1, colors.HexColor("#334155")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(firmas_table)
    story.append(Spacer(1, 10))

    # ── Pie ───────────────────────────────────────────────────────────────────
    generado = datetime.now(LAB_TZ).strftime("%d/%m/%Y %H:%M")
    story.append(Paragraph(
        f"<font color='#94a3b8' size='7'>Generado por RehabLab el {generado} (hora de Colombia) · {lab_name}</font>",
        ParagraphStyle("pie", parent=styles["Normal"], alignment=TA_CENTER),
    ))

    doc.build(story)
    return buf.getvalue()
