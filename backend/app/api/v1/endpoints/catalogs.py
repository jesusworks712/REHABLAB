"""Catálogos de apoyo para los formularios (unidades, bodegas, proveedores, tipos de incidente SKYLAB)."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.database import get_db
from app.schemas.catalog import MeasurementUnitRead, SupplierRead, WarehouseRead
from app.schemas.supplier import IncidentTypeGroup
from app.services import catalog_service, supplier_service

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.get("/units", response_model=list[MeasurementUnitRead])
async def list_units(db: AsyncSession = Depends(get_db)):
    return await catalog_service.listar_unidades(db)


@router.get("/warehouses", response_model=list[WarehouseRead])
async def list_warehouses(db: AsyncSession = Depends(get_db)):
    return await catalog_service.listar_bodegas(db)


@router.get("/suppliers", response_model=list[SupplierRead])
async def list_suppliers(db: AsyncSession = Depends(get_db)):
    return await catalog_service.listar_proveedores(db)


@router.get("/incident-types", response_model=list[IncidentTypeGroup])
async def list_incident_types(db: AsyncSession = Depends(get_db)):
    """Catálogo oficial de tipos de incidente de SKYLAB (PROV0000–PROV8012), agrupado por categoría."""
    return await supplier_service.tipos_incidente(db)
