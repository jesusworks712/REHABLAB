"""Equipos de laboratorio por sección y los procedimientos que se hacen en cada uno."""

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_CONFIGURACION, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import EquipmentWrite
from app.services import admin_service

router = APIRouter(dependencies=[Depends(get_current_user)])
editor = require_roles(*ROLES_CONFIGURACION)


@router.get("/")
async def list_equipment(section_id: int | None = None, db: AsyncSession = Depends(get_db)):
    return await admin_service.listar_equipos(db, section_id)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_equipment(data: EquipmentWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await admin_service.guardar_equipo(db, data, user.id)


@router.put("/{equipment_id}")
async def update_equipment(
    equipment_id: int, data: EquipmentWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)
):
    return await admin_service.guardar_equipo(db, data, user.id, equipment_id)
