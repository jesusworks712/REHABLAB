"""Gestión de usuarios (solo admin) y configuración del sistema (admin y coordinador)."""

import uuid

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_CONFIGURACION, ROLES_GESTION_USUARIOS, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import (
    ConfigUpdate, PasswordReset, SectionWrite, UnitWrite, UserAdminCreate, UserAdminUpdate, WarehouseWrite,
)
from app.services import admin_service

admin = require_roles(*ROLES_GESTION_USUARIOS)
router = APIRouter(dependencies=[Depends(admin)])


@router.get("/")
async def list_users(db: AsyncSession = Depends(get_db)):
    return await admin_service.listar_usuarios(db)


@router.get("/{user_id}")
async def get_user(user_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    return await admin_service.obtener_usuario(db, user_id)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_user(data: UserAdminCreate, db: AsyncSession = Depends(get_db), user: User = Depends(admin)):
    return await admin_service.crear_usuario(db, data, user.id)


@router.put("/{user_id}")
async def update_user(user_id: uuid.UUID, data: UserAdminUpdate, db: AsyncSession = Depends(get_db), user: User = Depends(admin)):
    return await admin_service.actualizar_usuario(db, user_id, data, user.id)


@router.post("/{user_id}/reset-password", status_code=status.HTTP_204_NO_CONTENT)
async def reset_password(user_id: uuid.UUID, data: PasswordReset, db: AsyncSession = Depends(get_db), user: User = Depends(admin)):
    await admin_service.restablecer_password(db, user_id, data.new_password, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Configuración ---------------------------------------------------------------------------------
settings_router = APIRouter(dependencies=[Depends(get_current_user)])
config = require_roles(*ROLES_CONFIGURACION)


@settings_router.get("/sections")
async def sections(db: AsyncSession = Depends(get_db)):
    return await admin_service.listar_secciones(db)


@settings_router.post("/sections", status_code=status.HTTP_201_CREATED)
async def create_section(data: SectionWrite, db: AsyncSession = Depends(get_db), user: User = Depends(config)):
    return await admin_service.guardar_seccion(db, data, user.id)


@settings_router.put("/sections/{section_id}")
async def update_section(section_id: int, data: SectionWrite, db: AsyncSession = Depends(get_db), user: User = Depends(config)):
    return await admin_service.guardar_seccion(db, data, user.id, section_id)


@settings_router.post("/warehouses", status_code=status.HTTP_201_CREATED)
async def create_warehouse(data: WarehouseWrite, db: AsyncSession = Depends(get_db), user: User = Depends(config)):
    return await admin_service.guardar_bodega(db, data, user.id)


@settings_router.put("/warehouses/{warehouse_id}")
async def update_warehouse(warehouse_id: int, data: WarehouseWrite, db: AsyncSession = Depends(get_db), user: User = Depends(config)):
    return await admin_service.guardar_bodega(db, data, user.id, warehouse_id)


@settings_router.post("/units", status_code=status.HTTP_201_CREATED)
async def create_unit(data: UnitWrite, db: AsyncSession = Depends(get_db), user: User = Depends(config)):
    return await admin_service.guardar_unidad(db, data, user.id)


@settings_router.put("/units/{unit_id}")
async def update_unit(unit_id: int, data: UnitWrite, db: AsyncSession = Depends(get_db), user: User = Depends(config)):
    return await admin_service.guardar_unidad(db, data, user.id, unit_id)


@settings_router.get("/parameters", dependencies=[Depends(config)])
async def parameters(db: AsyncSession = Depends(get_db)):
    return await admin_service.listar_parametros(db)


@settings_router.put("/parameters/{key}")
async def update_parameter(key: str, data: ConfigUpdate, db: AsyncSession = Depends(get_db), user: User = Depends(config)):
    return await admin_service.actualizar_parametro(db, key, data, user.id)
