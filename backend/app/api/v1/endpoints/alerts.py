"""Endpoints de alertas del sistema."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_GESTION_ALERTAS, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.alert import AlertGenerationResult, AlertRead, AlertResolve, AlertSeverity, AlertStatus, AlertSummary, AlertType
from app.schemas.common import Page
from app.services import alert_service
from app.services.audit_service import registrar_auditoria

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.get("/", response_model=Page[AlertRead])
async def list_alerts(
    db: AsyncSession = Depends(get_db),
    status: AlertStatus | None = None,
    severity: AlertSeverity | None = None,
    alert_type: AlertType | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
):
    """Listar alertas. Sin `status` devuelve todas."""
    return await alert_service.listar_alertas(db, alert_type, status, severity, page, per_page)


@router.get("/summary", response_model=AlertSummary)
async def alert_summary(db: AsyncSession = Depends(get_db)):
    """Alertas activas por tipo y severidad (badge del menú)."""
    return await alert_service.resumen_alertas(db)


@router.post("/generate", response_model=dict[str, AlertGenerationResult])
async def generate_alerts(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_GESTION_ALERTAS)),
):
    """Revisar vencimientos de lotes, stock mínimo, INVIMA y contratos."""
    resultado = await alert_service.generar_todas(db)
    creadas = sum(r.creadas for r in resultado.values())
    actualizadas = sum(r.actualizadas for r in resultado.values())
    cerradas = sum(r.cerradas for r in resultado.values())
    await registrar_auditoria(
        db, user_id=user.id, action="generate", entity_type="alert", entity_id=None,
        new_values={k: r.model_dump() for k, r in resultado.items()},
        description=f"{user.full_name} generó las alertas: {creadas} nuevas, {actualizadas} actualizadas "
                    f"y {cerradas} cerradas.",
    )
    return resultado


@router.patch("/{alert_id}/resolve", response_model=AlertRead)
async def resolve_alert(
    alert_id: int,
    data: AlertResolve,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_GESTION_ALERTAS)),
):
    """Marcar una alerta como resuelta indicando qué se hizo."""
    return await alert_service.resolver_alerta(db, alert_id, data.notas, user.id)
