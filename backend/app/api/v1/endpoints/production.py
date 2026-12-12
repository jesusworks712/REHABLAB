"""Producción del laboratorio (Cubo de Enterprise) y estadística para pedido."""

from io import BytesIO

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill, numbers
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ROLES_CALCULAR_ESTADISTICA, ROLES_PRODUCCION, ROLES_VER_ESTADISTICA, ROLES_VER_PRODUCCION, require_roles,
)
from app.core.database import get_db
from app.models.user import User
from app.services import production_service

router = APIRouter()
lector = require_roles(*ROLES_VER_PRODUCCION)
lector_estadistica = require_roles(*ROLES_VER_ESTADISTICA)
editor = require_roles(*ROLES_PRODUCCION)
calculador = require_roles(*ROLES_CALCULAR_ESTADISTICA)
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.post("/import/preview")
async def import_preview(
    year: int = Form(..., ge=2000, le=2100),
    month: int = Form(..., ge=1, le=12),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editor),
):
    """Lee el archivo y muestra columnas detectadas, registros, CUPS no reconocidos y excluidos."""
    return await production_service.vista_previa(db, await file.read(), file.filename or "", year, month)


@router.post("/import")
async def import_production(
    year: int = Form(..., ge=2000, le=2100),
    month: int = Form(..., ge=1, le=12),
    replace: bool = Form(False),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editor),
):
    return await production_service.importar(db, await file.read(), file.filename or "", year, month, user.id, replace)


@router.get("/imports", dependencies=[Depends(lector)])
async def imports(db: AsyncSession = Depends(get_db)):
    return await production_service.listar_importaciones(db)


@router.get("/summary/{year}/{month}", dependencies=[Depends(lector)])
async def summary(year: int, month: int, db: AsyncSession = Depends(get_db)):
    return await production_service.resumen(db, year, month)


@router.get("/summary/{year}/{month}/export", dependencies=[Depends(lector)])
async def summary_export(year: int, month: int, db: AsyncSession = Depends(get_db)):
    """Exporta el resumen de producción del mes a Excel (misma fuente que la página)."""
    data = await production_service.resumen(db, year, month)
    wb = Workbook()

    # --- Hoja 1: Por procedimiento ---
    ws = wb.active
    ws.title = "Por procedimiento"
    header_font = Font(name="Arial", bold=True, size=10)
    header_fill = PatternFill(start_color="1e3a5f", end_color="1e3a5f", fill_type="solid")
    header_font_w = Font(name="Arial", bold=True, size=10, color="FFFFFF")
    num_fmt = '#,##0'
    cop_fmt = '$#,##0'

    ws.append(["Resumen de producción", None, None, data["label"]])
    ws["A1"].font = Font(name="Arial", bold=True, size=12)
    ws.append(["Fuente:", {"importada": "Producción importada de Enterprise",
                           "registrada": "Exámenes registrados en RehabLab",
                           None: "Sin datos"}[data["source"]]])
    ws.append(["Total pruebas:", data["total_tests"], None, f"Pendientes de validar: {data['unvalidated_tests']}"])
    ws["B3"].number_format = num_fmt
    ws.append([])

    headers = ["CUPS", "Procedimiento", "Pruebas", "Valor", "Validado"]
    ws.append(headers)
    for i, h in enumerate(headers, 1):
        c = ws.cell(row=5, column=i)
        c.font = header_font_w
        c.fill = header_fill
        c.alignment = Alignment(horizontal="center")

    for row in data["by_procedure"]:
        r = ws.append([row["cups_code"], row["name"], row["tests"], round(row.get("value", 0)), "Sí" if row["validated"] else "Pendiente"])
        for cell in ws[ws.max_row]:
            cell.font = Font(name="Arial", size=10)
        ws.cell(row=ws.max_row, column=3).number_format = num_fmt
        ws.cell(row=ws.max_row, column=4).number_format = cop_fmt

    ws.column_dimensions["A"].width = 12
    ws.column_dimensions["B"].width = 45
    ws.column_dimensions["C"].width = 12
    ws.column_dimensions["D"].width = 16
    ws.column_dimensions["E"].width = 14

    # --- Hoja 2: Por sección ---
    ws2 = wb.create_sheet("Por sección")
    ws2.append(["Sección", "Pruebas", "Valor"])
    for i in range(1, 4):
        c = ws2.cell(row=1, column=i)
        c.font = header_font_w
        c.fill = header_fill
    for row in data["by_section"]:
        ws2.append([row["section"], row["tests"], round(row["value"])])
        ws2.cell(row=ws2.max_row, column=2).number_format = num_fmt
        ws2.cell(row=ws2.max_row, column=3).number_format = cop_fmt
    ws2.column_dimensions["A"].width = 25
    ws2.column_dimensions["B"].width = 12
    ws2.column_dimensions["C"].width = 16

    # --- Hoja 3: Por contrato ---
    ws3 = wb.create_sheet("Por contrato")
    ws3.append(["Contrato / EPS", "Pruebas", "Valor"])
    for i in range(1, 4):
        c = ws3.cell(row=1, column=i)
        c.font = header_font_w
        c.fill = header_fill
    for row in data["by_contract"]:
        ws3.append([row["contract"], row["tests"], round(row["value"])])
        ws3.cell(row=ws3.max_row, column=2).number_format = num_fmt
        ws3.cell(row=ws3.max_row, column=3).number_format = cop_fmt
    ws3.column_dimensions["A"].width = 35
    ws3.column_dimensions["B"].width = 12
    ws3.column_dimensions["C"].width = 16

    buf = BytesIO()
    wb.save(buf)
    nombre = f"produccion_{year}-{month:02d}.xlsx"
    return Response(
        content=buf.getvalue(), media_type=XLSX,
        headers={"Content-Disposition": f'attachment; filename="{nombre}"'},
    )


@router.get("/trend", dependencies=[Depends(lector)])
async def trend(months: int = Query(6, ge=1, le=24), db: AsyncSession = Depends(get_db)):
    return await production_service.tendencia(db, months)


@router.get("/statistics", dependencies=[Depends(lector_estadistica)])
async def statistics(period: str = Query(..., pattern=r"^\d{4}-(0[1-9]|1[0-2])$"), db: AsyncSession = Depends(get_db)):
    """Estadística para el pedido del mes `period` (AAAA-MM)."""
    return await production_service.obtener_estadistica(db, period)


@router.post("/calculate-statistics/{year}/{month}")
async def calculate(year: int, month: int, db: AsyncSession = Depends(get_db), user: User = Depends(calculador)):
    """Recalcula la estadística para el pedido de ese mes con los meses base anteriores (parámetro pedido_meses_base)."""
    return await production_service.calcular_estadistica(db, f"{year}-{month:02d}", user.id)


@router.get("/template", dependencies=[Depends(lector)])
async def template():
    """Plantilla de ejemplo con las columnas que se reconocen del Cubo."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Produccion"
    ws.append(["Código Prueba", "Prueba", "Cliente", "Sede", "Tarifa", "Estado de la muestra", "Fecha", "Orden", "Cantidad"])
    ws.append(["902210", "Hemograma IV", "NUEVA EPS", "Principal", 15000, "Validado", "15/11/2026", "OR-1001", 1])
    buf = BytesIO()
    wb.save(buf)
    return Response(content=buf.getvalue(), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="plantilla_produccion.xlsx"'})
