"""Endpoints del dashboard gerencial y de rentabilidad global."""

from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_DASHBOARD, ROLES_FINANZAS, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.profitability import (
    CostDistribution,
    DashboardOverview,
    ExpiringLot,
    GlobalProfitability,
    LossProcedure,
    ManagementKPIs,
    MonthPoint,
    SectionValue,
    TopProcedure,
)
from app.services import dashboard_service, profitability_service

# Dashboard gerencial: admin, coordinador y gerencia (matriz de permisos)
router = APIRouter(dependencies=[Depends(require_roles(*ROLES_DASHBOARD))])
finanzas = require_roles(*ROLES_FINANZAS)


def _sin_finanzas(kpis: ManagementKPIs) -> ManagementKPIs:
    return kpis.model_copy(update={"month_margin": None, "month_revenue": None})


@router.get("/overview", response_model=DashboardOverview)
async def overview(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    """Todo el dashboard en una petición. Márgenes y rentabilidad solo para roles financieros."""
    data = await dashboard_service.resumen(db)
    if user.role not in ROLES_FINANZAS:
        data = data.model_copy(update={"kpis": _sin_finanzas(data.kpis), "profit_by_contract": [], "loss_procedures": []})
    return data


@router.get("/kpis", response_model=ManagementKPIs)
async def get_kpis(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    kpis = await dashboard_service.kpis_gerenciales(db)
    return kpis if user.role in ROLES_FINANZAS else _sin_finanzas(kpis)


@router.get("/expiring-lots", response_model=list[ExpiringLot])
async def expiring_lots(db: AsyncSession = Depends(get_db), limit: int = Query(20, ge=1, le=200)):
    """Lotes con existencias vencidos o que vencen en ≤ 90 días, el más urgente primero."""
    return await dashboard_service.proximos_vencimientos(db, limit)


@router.get("/inventory-by-section", response_model=list[SectionValue])
async def inventory_by_section(db: AsyncSession = Depends(get_db)):
    return await dashboard_service.valor_inventario_por_seccion(db)


@router.get("/exam-trend", response_model=list[MonthPoint])
async def exam_trend(db: AsyncSession = Depends(get_db), meses: int = Query(6, ge=1, le=36)):
    return await dashboard_service.tendencia_examenes(db, meses)


@router.get("/top-procedures", response_model=list[TopProcedure])
async def top_procedures(
    db: AsyncSession = Depends(get_db),
    limit: int = Query(10, ge=1, le=50),
    user: User = Depends(get_current_user),
):
    """Los procedimientos más realizados en el mes. El margen solo para roles financieros."""
    top = await dashboard_service.top_procedimientos_mes(db, limit)
    if user.role not in ROLES_FINANZAS:
        top = [t.model_copy(update={"margin": None, "margin_percentage": None}) for t in top]
    return top


@router.get("/worst-margin-procedures", response_model=list[TopProcedure], dependencies=[Depends(finanzas)])
async def worst_margin(db: AsyncSession = Depends(get_db), limit: int = Query(10, ge=1, le=50)):
    """Los procedimientos de peor margen % (últimos 90 días)."""
    return await dashboard_service.top_procedimientos_perdida(db, limit)


@router.get("/cost-distribution/{procedure_id}", response_model=CostDistribution)
async def cost_distribution(procedure_id: int, db: AsyncSession = Depends(get_db)):
    """% insumos / mano de obra / indirectos de un procedimiento."""
    return await dashboard_service.distribucion_costos(db, procedure_id)


# --- Rentabilidad global (datos reales de procedure_logs) ---

@router.get("/profitability", response_model=GlobalProfitability, dependencies=[Depends(finanzas)])
async def global_profitability(db: AsyncSession = Depends(get_db), fecha_inicio: date | None = None, fecha_fin: date | None = None):
    return await profitability_service.rentabilidad_global(db, fecha_inicio, fecha_fin)


@router.get("/loss-procedures", response_model=list[LossProcedure], dependencies=[Depends(finanzas)])
async def loss_procedures(db: AsyncSession = Depends(get_db), fecha_inicio: date | None = None, fecha_fin: date | None = None):
    return await profitability_service.procedimientos_con_perdida(db, fecha_inicio, fecha_fin)


@router.get("/profitability-trend", response_model=list[MonthPoint], dependencies=[Depends(finanzas)])
async def profitability_trend(db: AsyncSession = Depends(get_db), meses: int = Query(6, ge=1, le=36)):
    return await profitability_service.tendencia_rentabilidad(db, None, meses)
