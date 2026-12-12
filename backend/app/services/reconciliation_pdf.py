"""Acta de hallazgos de la conciliación mensual en PDF (reportlab).

Solo incluye los productos con diferencia distinta de cero entre el consumo esperado
(producción × receta) y el real (salidas del inventario).
"""

from datetime import datetime
from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import landscape, letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.utils.dates import LAB_TZ

LAB = "REHABILITAR LABORATORIO CLÍNICO S.A.S."
TITULO = "ACTA DE HALLAZGOS — CONCILIACIÓN MENSUAL"
PRIMARY = colors.HexColor("#1e3a8a")
GRIS = colors.HexColor("#64748b")


def _num(v: float | None, dec: int = 2) -> str:
    """Formato colombiano: 1.234,5 (sin ceros decimales sobrantes)."""
    if v is None:
        return "—"
    txt = f"{v:,.{dec}f}".replace(",", "_").replace(".", ",").replace("_", ".")
    if "," in txt:
        txt = txt.rstrip("0").rstrip(",")
    return txt


def _estilos() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "lab": ParagraphStyle("lab", parent=base["Title"], fontSize=15, leading=18, textColor=PRIMARY, spaceAfter=2),
        "titulo": ParagraphStyle("titulo", parent=base["Heading2"], alignment=TA_CENTER, fontSize=12, spaceBefore=0, spaceAfter=4),
        "periodo": ParagraphStyle("periodo", parent=base["Normal"], alignment=TA_CENTER, fontSize=10, textColor=GRIS),
        "celda": ParagraphStyle("celda", parent=base["Normal"], fontSize=8, leading=10),
        "celda_der": ParagraphStyle("celda_der", parent=base["Normal"], fontSize=8, leading=10, alignment=TA_RIGHT),
        "encab": ParagraphStyle("encab", parent=base["Normal"], fontSize=8, leading=10, textColor=colors.white, fontName="Helvetica-Bold"),
        "normal": ParagraphStyle("normal", parent=base["Normal"], fontSize=9, leading=12),
        "pie": ParagraphStyle("pie", parent=base["Normal"], fontSize=8, textColor=GRIS),
    }


def generar_acta_pdf(data: dict) -> bytes:
    """`data` es la respuesta de `reconciliation_service.obtener`."""
    st = _estilos()
    generado = datetime.now(LAB_TZ)
    filas = [f for f in data["rows"] if abs(f["difference"]) > 1e-6]
    justificadas = sum(1 for f in filas if f["justification"])
    pendientes = sum(1 for f in filas if not f["justification"] and not f["within_tolerance"])
    tolerancia = sum(1 for f in filas if not f["justification"] and f["within_tolerance"])

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=landscape(letter), leftMargin=1.5 * cm, rightMargin=1.5 * cm, topMargin=1.4 * cm, bottomMargin=1.6 * cm,
        title=f"Acta de hallazgos {data['label']}", author="RehabLab",
    )

    def pie(canvas, d):
        canvas.saveState()
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(GRIS)
        canvas.drawString(d.leftMargin, 0.9 * cm, f"Generado por RehabLab el {generado:%d/%m/%Y %I:%M} {'a. m.' if generado.hour < 12 else 'p. m.'}")
        canvas.drawRightString(d.pagesize[0] - d.rightMargin, 0.9 * cm, f"{TITULO} · {data['label']} · Página {d.page}")
        canvas.restoreState()

    story = [
        Paragraph(LAB, st["lab"]),
        Paragraph(TITULO, st["titulo"]),
        Paragraph(f"Período: <b>{escape(data['label'])}</b> · Estado del período: {escape(data['period_status'])} · "
                  f"Tolerancia: ±{_num(data['tolerance_pct'], 1)} %", st["periodo"]),
        Spacer(1, 10),
    ]

    if not data["generated"]:
        story.append(Paragraph("La conciliación de este período no se ha generado.", st["normal"]))
    elif not filas:
        story.append(Paragraph("No hay productos con diferencia entre el consumo esperado y el real en este período.", st["normal"]))
    else:
        encab = ["Producto", "Sección", "Consumo esperado\n(producción × receta)", "Consumo real\n(salidas)",
                 "Diferencia", "Dif. %", "Justificación"]
        tabla = [[Paragraph(escape(h).replace("\n", "<br/>"), st["encab"]) for h in encab]]
        estilos_fila = []
        for idx, f in enumerate(filas, start=1):
            unidad = f" {f['unit']}" if f["unit"] else ""
            prod = f"<b>{escape(f['product_name'])}</b>" + (f"<br/><font color='#64748b'>{escape(f['internal_code'])}</font>" if f["internal_code"] else "")
            if f["justification"]:
                just = f"<b>{escape(f['justification_label'] or '')}</b>: {escape(f['justification'])}"
                if f["justified_by"]:
                    just += f"<br/><font color='#64748b'>{escape(f['justified_by'])}</font>"
            elif f["within_tolerance"]:
                just = "<font color='#64748b'>Dentro de tolerancia</font>"
            else:
                just = "<font color='#b91c1c'><b>PENDIENTE</b></font>"
            pct = "—" if f["difference_pct"] is None else f"{'+' if f['difference_pct'] > 0 else ''}{_num(f['difference_pct'], 1)} %"
            tabla.append([
                Paragraph(prod, st["celda"]),
                Paragraph(escape(f["section"] or "—"), st["celda"]),
                Paragraph(_num(f["expected"]) + unidad, st["celda_der"]),
                Paragraph(_num(f["actual"]) + unidad, st["celda_der"]),
                Paragraph(f"{'+' if f['difference'] > 0 else ''}{_num(f['difference'])}{unidad}", st["celda_der"]),
                Paragraph(pct, st["celda_der"]),
                Paragraph(just, st["celda"]),
            ])
            if not f["justification"] and not f["within_tolerance"]:
                estilos_fila.append(("BACKGROUND", (0, idx), (-1, idx), colors.HexColor("#fef2f2")))
        anchos = [5.4 * cm, 2.8 * cm, 3.0 * cm, 2.6 * cm, 2.4 * cm, 1.7 * cm, 6.8 * cm]
        t = Table(tabla, colWidths=anchos, repeatRows=1)
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), PRIMARY),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            *estilos_fila,
        ]))
        story.append(t)

    resumen = Table(
        [["Productos con diferencia", "Justificados", "Pendientes de justificar", "Dentro de tolerancia (sin justificar)"],
         [str(len(filas)), str(justificadas), str(pendientes), str(tolerancia)]],
        colWidths=[6.2 * cm] * 4,
    )
    resumen.setStyle(TableStyle([
        ("FONT", (0, 0), (-1, 0), "Helvetica", 8),
        ("TEXTCOLOR", (0, 0), (-1, 0), GRIS),
        ("FONT", (0, 1), (-1, 1), "Helvetica-Bold", 14),
        ("TEXTCOLOR", (2, 1), (2, 1), colors.HexColor("#b91c1c") if pendientes else colors.black),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#cbd5e1")),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#e2e8f0")),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))

    firmas = Table(
        [["", "", "", "", ""],
         ["Coordinadora del laboratorio", "", "Bacteriólogo(a) responsable", "", "Calidad / Auditoría"],
         ["Nombre y firma", "", "Nombre y firma", "", "Nombre y firma"]],
        colWidths=[7 * cm, 1.5 * cm, 7 * cm, 1.5 * cm, 7 * cm], rowHeights=[1.6 * cm, None, None],
    )
    firmas.setStyle(TableStyle([
        ("LINEBELOW", (0, 0), (0, 0), 0.8, colors.black),
        ("LINEBELOW", (2, 0), (2, 0), 0.8, colors.black),
        ("LINEBELOW", (4, 0), (4, 0), 0.8, colors.black),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("FONT", (0, 1), (-1, 1), "Helvetica-Bold", 9),
        ("FONT", (0, 2), (-1, 2), "Helvetica", 8),
        ("TEXTCOLOR", (0, 2), (-1, 2), GRIS),
    ]))

    story += [
        Spacer(1, 14),
        KeepTogether([
            Paragraph("<b>Resumen</b>", st["normal"]), Spacer(1, 4), resumen, Spacer(1, 6),
            Paragraph("Diferencia = consumo real − consumo esperado. Una diferencia positiva indica que salió más inventario del "
                      "que explica la producción. Esta acta no ajusta el inventario.", st["pie"]),
            Spacer(1, 18), firmas,
        ]),
    ]
    doc.build(story, onFirstPage=pie, onLaterPages=pie)
    return buf.getvalue()
