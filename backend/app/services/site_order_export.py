"""Exportación de pedidos a sedes en Excel y PDF."""

from datetime import datetime
from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.models.site_orders import SiteOrder
from app.utils.dates import LAB_TZ
from app.utils.excel import Col, Report, Sheet, build_xlsx

MESES = [
    "", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]

LAB = "REHABILITAR LABORATORIO CLÍNICO S.A.S."
PRIMARY = colors.HexColor("#1e3a5f")
GRIS = colors.HexColor("#64748b")
ACCENT = colors.HexColor("#1a73e8")


def generar_excel(order: SiteOrder) -> bytes:
    periodo = f"{MESES[order.month]} {order.year}"
    rows = []
    for i, item in enumerate(order.items, 1):
        rows.append({
            "n": i,
            "nombre": item.product.name,
            "presentacion": item.product.presentation or "",
            "proveedor": item.product.default_supplier or "",
            "cantidad": item.quantity,
            "entregada": item.quantity_delivered,
            "notas": item.notes or "",
        })

    columns = [
        Col(header="N.°", key="n", kind="int", width=6),
        Col(header="Nombre del insumo", key="nombre", width=45),
        Col(header="Presentación", key="presentacion", width=25),
        Col(header="Proveedor", key="proveedor", width=18),
        Col(header="Cantidad", key="cantidad", kind="int", width=12),
        Col(header="Entregada", key="entregada", kind="int", width=12),
        Col(header="Notas", key="notas", width=20),
    ]

    estado = order.status.capitalize()
    report = Report(
        title=f"Pedido {order.order_number} — {order.location.name}",
        filename=f"pedido_{order.order_number}",
        sheets=[Sheet(
            name=order.location.name[:31],
            columns=columns,
            rows=rows,
            summary=[
                ("Sede", order.location.name, "text"),
                ("Período", periodo, "text"),
                ("Estado", estado, "text"),
                ("Total productos", len(rows), "int"),
            ],
            notes=[order.notes] if order.notes else [],
        )],
        filters=[f"Sede: {order.location.name}", f"Período: {periodo}"],
    )
    return build_xlsx(report, LAB)


def generar_pdf(order: SiteOrder) -> bytes:
    periodo = f"{MESES[order.month]} {order.year}"
    generado = datetime.now(LAB_TZ)

    base = getSampleStyleSheet()
    st = {
        "lab": ParagraphStyle("lab", parent=base["Title"], fontSize=14, leading=17, textColor=PRIMARY, spaceAfter=2),
        "titulo": ParagraphStyle("titulo", parent=base["Heading2"], alignment=TA_CENTER, fontSize=11, spaceBefore=0, spaceAfter=4),
        "info": ParagraphStyle("info", parent=base["Normal"], alignment=TA_CENTER, fontSize=9, textColor=GRIS),
        "celda": ParagraphStyle("celda", parent=base["Normal"], fontSize=8, leading=10),
        "celda_der": ParagraphStyle("celda_der", parent=base["Normal"], fontSize=8, leading=10, alignment=TA_RIGHT),
        "encab": ParagraphStyle("encab", parent=base["Normal"], fontSize=8, leading=10, textColor=colors.white, fontName="Helvetica-Bold"),
        "normal": ParagraphStyle("normal", parent=base["Normal"], fontSize=9, leading=12),
        "pie": ParagraphStyle("pie", parent=base["Normal"], fontSize=8, textColor=GRIS),
        "firma": ParagraphStyle("firma", parent=base["Normal"], fontSize=9, leading=12, alignment=TA_CENTER),
    }

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=letter, leftMargin=1.5 * cm, rightMargin=1.5 * cm,
        topMargin=1.4 * cm, bottomMargin=2 * cm,
        title=f"Pedido {order.order_number}", author="RehabLab",
    )

    estado_label = {
        "borrador": "Borrador",
        "enviado": "Enviado",
        "entregado": "Entregado",
        "cancelado": "Cancelado",
    }

    def pie_pagina(canvas, d):
        canvas.saveState()
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(GRIS)
        canvas.drawString(d.leftMargin, 1 * cm,
                          f"Generado por RehabLab el {generado:%d/%m/%Y %I:%M %p}")
        canvas.drawRightString(d.pagesize[0] - d.rightMargin, 1 * cm,
                               f"Pedido {order.order_number} · Página {d.page}")
        canvas.restoreState()

    story = [
        Paragraph(LAB, st["lab"]),
        Paragraph("FORMATO DE PEDIDO MENSUAL DE LABORATORIO CLÍNICO", st["titulo"]),
        Paragraph(
            f"<b>{escape(order.location.name)}</b> · {escape(periodo)} · "
            f"Estado: {estado_label.get(order.status, order.status)} · "
            f"N.° {escape(order.order_number)}",
            st["info"],
        ),
        Spacer(1, 12),
    ]

    # Table header
    encabezados = [
        Paragraph("N.°", st["encab"]),
        Paragraph("Nombre del insumo", st["encab"]),
        Paragraph("Cantidad", st["encab"]),
        Paragraph("Entregada", st["encab"]),
        Paragraph("Presentación", st["encab"]),
        Paragraph("Proveedor", st["encab"]),
    ]

    filas = [encabezados]
    for i, item in enumerate(order.items, 1):
        filas.append([
            Paragraph(str(i), st["celda_der"]),
            Paragraph(escape(item.product.name), st["celda"]),
            Paragraph(str(item.quantity), st["celda_der"]),
            Paragraph(str(item.quantity_delivered) if item.quantity_delivered is not None else "", st["celda_der"]),
            Paragraph(escape(item.product.presentation or ""), st["celda"]),
            Paragraph(escape(item.product.default_supplier or ""), st["celda"]),
        ])

    col_widths = [1.2 * cm, 8 * cm, 2 * cm, 2 * cm, 4 * cm, 3 * cm]

    tabla = Table(filas, colWidths=col_widths, repeatRows=1)
    tabla.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), PRIMARY),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#e5e7eb")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))

    story.append(tabla)
    story.append(Spacer(1, 10))
    story.append(Paragraph(f"<b>Total: {len(order.items)} productos</b>", st["normal"]))

    if order.notes:
        story.append(Spacer(1, 8))
        story.append(Paragraph(f"<b>Observaciones:</b> {escape(order.notes)}", st["normal"]))

    # Firma
    story.append(Spacer(1, 40))
    nombre_creador = order.creator.full_name if order.creator else ""
    firma_data = [
        [Paragraph("_________________________", st["firma"])],
        [Paragraph(f"<b>{escape(nombre_creador)}</b>", st["firma"])],
        [Paragraph("Elaborado por", st["firma"])],
    ]
    firma_table = Table(firma_data, colWidths=[8 * cm])
    firma_table.setStyle(TableStyle([
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    story.append(firma_table)

    doc.build(story, onFirstPage=pie_pagina, onLaterPages=pie_pagina)
    return buf.getvalue()
