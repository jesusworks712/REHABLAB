"""Endpoints de costeo y rentabilidad."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import text

from app.api.deps import (
    ROLES_COSTEO_ESCRITURA,
    ROLES_FINANZAS,
    ROLES_REGISTRO_EXAMENES,
    ROLES_VER_COSTOS_INDIRECTOS,
    get_current_user,
    require_roles,
)
from app.core.database import get_db
from app.models.user import User
from app.schemas.common import Page
from app.schemas.costing import CostBreakdown, CostingSettings, ExamCreate, ExamDetail, ExamRead, OverheadRead, OverheadWrite
from app.services import costing_service

router = APIRouter(dependencies=[Depends(get_current_user)])
editor = require_roles(*ROLES_COSTEO_ESCRITURA)


@router.get("/procedure/{procedure_id}", response_model=CostBreakdown)
async def get_procedure_cost(procedure_id: int, db: AsyncSession = Depends(get_db)):
    """Costo de un procedimiento: insumos directos + mano de obra + indirectos."""
    return await costing_service.calcular_costo_total_procedimiento(db, procedure_id)


# --- Costos indirectos y configuración ---

@router.get("/overhead", response_model=Page[OverheadRead])
async def list_overhead(
    db: AsyncSession = Depends(get_db),
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    _: User = Depends(require_roles(*ROLES_VER_COSTOS_INDIRECTOS)),
):
    return await costing_service.listar_costos_indirectos(db, page, per_page)


@router.post("/overhead", response_model=OverheadRead, status_code=status.HTTP_201_CREATED)
async def create_overhead(data: OverheadWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await costing_service.crear_costo_indirecto(db, data, user.id)


@router.put("/overhead/{cost_id}", response_model=OverheadRead)
async def update_overhead(
    cost_id: int, data: OverheadWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)
):
    return await costing_service.actualizar_costo_indirecto(db, cost_id, data, user.id)


@router.delete("/overhead/{cost_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_overhead(cost_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    await costing_service.eliminar_costo_indirecto(db, cost_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/settings", response_model=CostingSettings)
async def get_settings_(db: AsyncSession = Depends(get_db)):
    return CostingSettings(monthly_exam_volume=await costing_service.obtener_volumen_mensual(db))


@router.put("/settings", response_model=CostingSettings)
async def update_settings(data: CostingSettings, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    if data.monthly_exam_volume is None:
        raise HTTPException(status_code=422, detail="Indica los exámenes estimados por mes")
    return await costing_service.actualizar_volumen_mensual(db, data.monthly_exam_volume, user.id)


# --- Exámenes realizados ---

@router.get("/exams", response_model=Page[ExamRead])
async def list_exams(
    db: AsyncSession = Depends(get_db),
    procedure_id: int | None = None,
    contract_id: int | None = None,
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(25, ge=1, le=200),
):
    """Exámenes realizados, filtrables por procedimiento, contrato y rango de fechas (hora de Bogotá)."""
    return await costing_service.listar_examenes(
        db, procedure_id, page, per_page, contract_id=contract_id, fecha_inicio=fecha_inicio, fecha_fin=fecha_fin
    )


@router.get("/exams/{exam_id}", response_model=ExamDetail)
async def get_exam(exam_id: int, db: AsyncSession = Depends(get_db)):
    """Examen con el detalle de qué lote se usó y a qué precio."""
    return await costing_service.obtener_examen(db, exam_id)


@router.post("/exams", response_model=ExamDetail, status_code=status.HTTP_201_CREATED)
async def register_exam(
    data: ExamCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_REGISTRO_EXAMENES)),
):
    """Registrar un examen realizado: descuenta insumos por FEFO y guarda su costo."""
    return await costing_service.registrar_examen_realizado(db, data, user.id)


@router.get("/profitability", dependencies=[Depends(require_roles(*ROLES_FINANZAS))])
async def get_profitability(
    db: AsyncSession = Depends(get_db),
    contract_id: int | None = None,
):
    """Obtener análisis de rentabilidad por contrato y procedimiento."""
    query = "SELECT * FROM vw_profitability"
    params = {}

    if contract_id:
        query += " WHERE contract_id = :cid"
        params["cid"] = contract_id

    query += " ORDER BY margin_percentage ASC"

    result = await db.execute(text(query), params)
    rows = result.mappings().all()
    return list(rows)


@router.get("/profitability/summary", dependencies=[Depends(require_roles(*ROLES_FINANZAS))])
async def profitability_summary(db: AsyncSession = Depends(get_db)):
    """Resumen de rentabilidad: procedimientos con mayor y menor margen."""
    query = text("""
        SELECT
            entity_name,
            COUNT(*) AS total_procedures,
            AVG(margin_percentage) AS avg_margin_pct,
            SUM(total_margin) AS total_margin_value,
            SUM(CASE WHEN margin_percentage < 0 THEN 1 ELSE 0 END) AS negative_margin_count
        FROM vw_profitability
        GROUP BY entity_name, contract_id
        ORDER BY avg_margin_pct ASC
    """)
    result = await db.execute(query)
    return list(result.mappings().all())
