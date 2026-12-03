"""Consulta del log de auditoría (Resolución 3100 de 2019).

Solo admin y auditor (matriz de permisos). audit_service.ALCANCE_POR_ROL permite limitar
categorías por rol si se vuelve a abrir a otros roles.
"""

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_VER_AUDITORIA, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.audit import AuditEntry, AuditScope, AuditUser
from app.schemas.common import Page
from app.services import audit_service, report_service

router = APIRouter(dependencies=[Depends(get_current_user)])
lector = require_roles(*ROLES_VER_AUDITORIA)


@router.get("/", response_model=Page[AuditEntry])
async def list_audit(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(lector),
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    category: str | None = Query(None, max_length=30),
    entity_type: str | None = Query(None, max_length=50),
    entity_id: str | None = Query(None, max_length=50),
    action: str | None = Query(None, max_length=100),
    user_id: uuid.UUID | None = None,
    q: str | None = Query(None, max_length=200, description="Búsqueda por texto en la descripción"),
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=500),
):
    """Acciones del sistema con búsqueda full-text (español) y filtros."""
    return await audit_service.listar_auditoria(
        db, user.role, fecha_inicio, fecha_fin, category, entity_type, entity_id, action, user_id, q, page, per_page
    )


@router.get("/scope", response_model=AuditScope)
async def scope(user: User = Depends(lector)):
    """Categorías que el rol puede consultar (para armar los filtros)."""
    return AuditScope(categories=audit_service.categorias_permitidas(user.role))


@router.get("/users", response_model=list[AuditUser], dependencies=[Depends(lector)])
async def users(db: AsyncSession = Depends(get_db)):
    return await audit_service.usuarios_auditoria(db)


@router.get("/export")
async def export(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(lector),
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    category: str | None = Query(None, max_length=30),
    entity_type: str | None = Query(None, max_length=50),
    entity_id: str | None = Query(None, max_length=50),
    user_id: uuid.UUID | None = None,
    q: str | None = Query(None, max_length=200),
):
    """Excel con los mismos filtros de la página (por defecto, últimos 30 días)."""
    from app.api.v1.endpoints.reports import descargar

    report = await report_service.reporte_auditoria(
        db, user.role, fecha_inicio, fecha_fin, category, entity_type, entity_id, user_id, q
    )
    return await descargar(db, report, user)
