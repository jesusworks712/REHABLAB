"""Descarga de reportes en Excel."""

import uuid
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ROLES_AUDITORIA, ROLES_FINANZAS, ROLES_HISTORIAL_EXAMENES, ROLES_REPORTES, ROLES_REPORTES_COMPRAS,
    ROLES_VER_AUDITORIA, ROLES_VER_PRODUCCION, get_current_user, require_roles,
)
from app.core.database import get_db
from app.models.user import User
from app.schemas.management import EpsReport, MonthlyComparison, ProductionReport, SupplyConsumptionReport
from app.services import lab_report_service, management_report_service, report_service
from app.services.audit_service import registrar_auditoria
from app.utils.excel import Report

router = APIRouter(dependencies=[Depends(get_current_user)])
reportes = require_roles(*ROLES_REPORTES)
auditoria = require_roles(*ROLES_AUDITORIA)
# Compras ve los reportes de inventario y abastecimiento (sin rentabilidad)
compras = require_roles(*ROLES_REPORTES_COMPRAS)

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
Format = Literal["xlsx"]


async def descargar(db: AsyncSession, report: Report, user: User) -> Response:
    """Genera el Excel y deja en la auditoría quién lo descargó y con qué filtros."""
    content = await report_service.generar_xlsx(db, report)
    filtros = " · ".join(report.filters[:1]) if report.filters else "sin filtros"
    await registrar_auditoria(
        db, user_id=user.id, action="export", entity_type="report", entity_id=None,
        new_values={"reporte": report.title, "archivo": report.filename, "filtros": report.filters},
        description=f"{user.full_name} descargó el reporte «{report.title}» ({filtros}).",
    )
    return Response(
        content=content,
        media_type=XLSX,
        headers={"Content-Disposition": f'attachment; filename="{report.filename}"'},
    )


_descargar = descargar


@router.get("/inventory")
async def inventory(format: Format = "xlsx", db: AsyncSession = Depends(get_db), user: User = Depends(compras)):
    """Inventario valorizado por sección (corte a hoy)."""
    return await _descargar(db, await report_service.reporte_inventario_valorizado(db), user)


@router.get("/movements")
async def movements(
    start_date: date | None = None,
    end_date: date | None = None,
    product_id: int | None = None,
    format: Format = "xlsx",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(compras),
):
    """Kardex del periodo (por defecto, últimos 30 días)."""
    return await _descargar(db, await report_service.reporte_movimientos(db, start_date, end_date, product_id), user)


@router.get("/profitability")
async def profitability(
    start_date: date | None = None,
    end_date: date | None = None,
    contract_id: int | None = None,
    format: Format = "xlsx",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(reportes),
):
    return await _descargar(db, await report_service.reporte_rentabilidad(db, start_date, end_date, contract_id), user)


@router.get("/expiring")
async def expiring(
    days: int = Query(30, ge=1, le=365),
    format: Format = "xlsx",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(compras),
):
    return await _descargar(db, await report_service.reporte_vencimientos(db, days), user)


@router.get("/costs")
async def costs(
    start_date: date | None = None,
    end_date: date | None = None,
    format: Format = "xlsx",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(reportes),
):
    return await _descargar(db, await report_service.reporte_costos_por_procedimiento(db, start_date, end_date), user)


@router.get("/purchase-suggestions")
async def purchase_suggestions(format: Format = "xlsx", db: AsyncSession = Depends(get_db), user: User = Depends(compras)):
    return await _descargar(db, await report_service.sugerencia_pedidos(db), user)


# --- Trazabilidad (Resolución 3100): también para el rol auditor ---

@router.get("/exam-traceability")
async def exam_traceability(
    start_date: date | None = None,
    end_date: date | None = None,
    format: Format = "xlsx",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auditoria),
):
    """Exámenes con paciente, operario, costos y el lote de cada insumo usado."""
    return await _descargar(db, await report_service.reporte_trazabilidad_examenes(db, start_date, end_date), user)


@router.get("/audit-log")
async def audit_log(
    start_date: date | None = None,
    end_date: date | None = None,
    entity_type: str | None = Query(None, max_length=50),
    category: str | None = Query(None, max_length=30),
    format: Format = "xlsx",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_VER_AUDITORIA)),
):
    """Log de auditoría limitado al alcance del rol (igual que /audit/export)."""
    report = await report_service.reporte_auditoria(db, user.role, start_date, end_date, category, entity_type)
    return await descargar(db, report, user)


# --- Reportes gerenciales: en pantalla (format=json) o en Excel (format=xlsx) ---

Salida = Literal["json", "xlsx"]


@router.get("/production", response_model=ProductionReport)
async def production(
    start_date: date | None = None,
    end_date: date | None = None,
    procedure_id: int | None = None,
    contract_id: int | None = None,
    format: Salida = "json",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_VER_PRODUCCION)),
):
    """Producción por procedimiento: cantidad, costo, ingreso (cantidad × tarifa) y margen."""
    data = await management_report_service.produccion_datos(db, start_date, end_date, procedure_id, contract_id)
    if format == "json":
        return data
    return await _descargar(db, await management_report_service.produccion_excel(db, data, procedure_id, contract_id), user)


@router.get("/eps-profitability", response_model=EpsReport)
async def eps_profitability(
    start_date: date | None = None,
    end_date: date | None = None,
    contract_id: int | None = None,
    format: Salida = "json",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(reportes),
):
    """Rentabilidad por contrato/EPS con semáforo (> 20 % verde, 10–20 % amarillo, < 10 % rojo)."""
    data = await management_report_service.rentabilidad_eps_datos(db, start_date, end_date, contract_id)
    if format == "json":
        return data
    return await _descargar(db, await management_report_service.rentabilidad_eps_excel(db, data, contract_id), user)


@router.get("/monthly-comparison", response_model=MonthlyComparison)
async def monthly_comparison(
    months: list[str] = Query(..., description="Meses AAAA-MM (2 o más)"),
    format: Salida = "json",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(reportes),
):
    """Exámenes, ingreso, costo y margen por mes; alerta si el margen cae más de 5 puntos."""
    data = await management_report_service.comparativo_mensual_datos(db, months)
    if format == "json":
        return data
    return await _descargar(db, management_report_service.comparativo_mensual_excel(data), user)


@router.get("/supply-consumption", response_model=SupplyConsumptionReport)
async def supply_consumption(
    start_date: date | None = None,
    end_date: date | None = None,
    product_id: int | None = None,
    format: Salida = "json",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(compras),
):
    """Consumo de insumos y días de cobertura con el stock útil (< 15 días se resalta)."""
    data = await management_report_service.consumo_insumos_datos(db, start_date, end_date, product_id)
    if format == "json":
        return data
    return await _descargar(db, await management_report_service.consumo_insumos_excel(db, data, product_id), user)


@router.get("/exam-history")
async def exam_history(
    start_date: date | None = None,
    end_date: date | None = None,
    procedure_id: int | None = None,
    contract_id: int | None = None,
    performed_by: uuid.UUID | None = None,
    format: Format = "xlsx",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_HISTORIAL_EXAMENES)),
):
    """Historial de exámenes con los filtros de la página. El auxiliar solo exporta los suyos, sin tarifa ni margen."""
    if user.role == "auxiliar":
        performed_by = user.id
    report = await management_report_service.historial_examenes_excel(
        db, start_date, end_date, procedure_id, contract_id, performed_by, user.role in ROLES_FINANZAS
    )
    return await _descargar(db, report, user)


# --- Reportes del flujo del laboratorio ---

@router.get("/fpi/{year}/{month}")
async def fpi(year: int, month: int, format: Salida = "json", db: AsyncSession = Depends(get_db), user: User = Depends(reportes)):
    """Informe FPI para contabilidad: stock inicial/final, compras por proveedor y factura, IVA, consumo."""
    if format == "json":
        return await lab_report_service.fpi_datos(db, year, month)
    return await _descargar(db, await lab_report_service.fpi_excel(db, year, month), user)


@router.get("/cost-per-test")
async def cost_per_test(
    section_id: int | None = None, format: Salida = "json", db: AsyncSession = Depends(get_db), user: User = Depends(reportes)
):
    """Costo por prueba: insumos + mano de obra + indirectos vs tarifa promedio, con semáforo."""
    if format == "json":
        return await lab_report_service.costo_por_prueba_datos(db, section_id)
    return await _descargar(db, await lab_report_service.costo_por_prueba_excel(db, section_id), user)


@router.get("/profitability-by-contract", response_model=EpsReport)
async def profitability_by_contract(
    start_date: date | None = None, end_date: date | None = None, contract_id: int | None = None,
    format: Salida = "json", db: AsyncSession = Depends(get_db), user: User = Depends(reportes),
):
    """Igual que /eps-profitability (nombre del requerimiento)."""
    return await eps_profitability(start_date, end_date, contract_id, format, db, user)


@router.get("/consumption-by-section/{year}/{month}")
async def consumption_by_section(
    year: int, month: int, format: Salida = "json", db: AsyncSession = Depends(get_db), user: User = Depends(compras)
):
    """Consumo (salidas) y pérdidas por sección del mes."""
    if format == "json":
        return await lab_report_service.consumo_seccion_datos(db, year, month)
    return await _descargar(db, await lab_report_service.consumo_seccion_excel(db, year, month), user)


@router.get("/stock-valuation")
async def stock_valuation(format: Salida = "json", db: AsyncSession = Depends(get_db), user: User = Depends(compras)):
    """Valorización del inventario por proveedor."""
    if format == "json":
        return await lab_report_service.valorizacion_proveedor_datos(db)
    return await _descargar(db, await lab_report_service.valorizacion_proveedor_excel(db), user)


@router.get("/expiring-products")
async def expiring_products(days: int = Query(90, ge=1, le=365), db: AsyncSession = Depends(get_db), user: User = Depends(compras)):
    """Igual que /expiring (nombre del requerimiento): lotes por vencer con valor en riesgo."""
    return await _descargar(db, await report_service.reporte_vencimientos(db, days), user)


@router.get("/audit-trail")
async def audit_trail(
    start_date: date | None = None, end_date: date | None = None, q: str | None = Query(None, max_length=200),
    db: AsyncSession = Depends(get_db), user: User = Depends(require_roles(*ROLES_VER_AUDITORIA)),
):
    """Log de auditoría con búsqueda de texto completo en español (Excel)."""
    report = await report_service.reporte_auditoria(db, user.role, start_date, end_date, None, None, q=q)
    return await descargar(db, report, user)


@router.get("/cross-flow/{year}/{month}")
async def cross_flow(
    year: int, month: int,
    section_id: int | None = None,
    format: Literal["json", "xlsx"] = "json",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_REPORTES)),
):
    """Conciliación cruzada: exámenes registrados vs. reactivos entregados por bodega.

    Muestra, por sección y producto, cuánto se consumió según los exámenes (receta × cantidad)
    y cuánto entregó Jair vía solicitudes de reactivos en el mismo mes.
    La diferencia positiva indica que el inventario "extra" viene de las solicitudes;
    negativa sugiere que los exámenes consumieron más de lo que Jair entregó.
    """
    data = await lab_report_service.reporte_flujo_cruzado(db, year, month, section_id)
    if format == "json":
        return data
    report = await lab_report_service.reporte_flujo_cruzado_excel(db, year, month, section_id)
    return await descargar(db, report, user)
