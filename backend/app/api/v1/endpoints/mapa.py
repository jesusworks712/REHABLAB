"""Mapa del sistema: roles y flujos (capa A) y actividad real desde la auditoría (capa B).

El permiso se valida aquí (ROLES_MAPA); el bacteriólogo además queda fuera en router.py.
"""

from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_MAPA, require_roles
from app.core.database import get_db
from app.mapa.flujos import EVENTOS, mapa_roles
from app.models.user import User
from app.services import mapa_service
from app.services.exceptions import BusinessRuleError
from app.utils.dates import hoy_bogota

lector = require_roles(*ROLES_MAPA)
router = APIRouter(dependencies=[Depends(lector)])


@router.get("/roles")
async def roles():
    """Roles, módulos por rol (desde los permisos) y flujos declarados en app/mapa/flujos.py."""
    return mapa_roles()


@router.get("/actividad")
async def actividad(
    desde: date | None = None, hasta: date | None = None, seccion: int | None = None,
    tipo: str | None = Query(default=None, description="solicitud, aprobacion, entrega…"),
    agrupar: Literal["persona", "rol"] = "rol",
    db: AsyncSession = Depends(get_db), user: User = Depends(lector),
):
    hasta = hasta or hoy_bogota()
    desde = desde or hasta - timedelta(days=6)
    if desde > hasta:
        raise BusinessRuleError("La fecha inicial es posterior a la final")
    if (hasta - desde).days > 366:
        raise BusinessRuleError("El período máximo es de un año")
    if tipo and tipo not in EVENTOS:
        raise BusinessRuleError(f"Tipo de evento desconocido: {tipo}")
    return await mapa_service.actividad(db, user, desde, hasta, agrupar, seccion, tipo)


@router.get("/pendientes")
async def pendientes(db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    return await mapa_service.pendientes(db, user)
