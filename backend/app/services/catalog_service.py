"""Catálogos de apoyo para formularios: unidades, bodegas y proveedores."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.product import MeasurementUnit, Warehouse
from app.models.supplier import Supplier


async def listar_unidades(db: AsyncSession) -> list[MeasurementUnit]:
    result = await db.execute(select(MeasurementUnit).order_by(MeasurementUnit.name))
    return list(result.scalars().all())


async def listar_bodegas(db: AsyncSession) -> list[Warehouse]:
    result = await db.execute(
        select(Warehouse).where(Warehouse.is_active.is_(True)).order_by(Warehouse.name)
    )
    return list(result.scalars().all())


async def listar_proveedores(db: AsyncSession) -> list[Supplier]:
    result = await db.execute(
        select(Supplier).where(Supplier.is_active.is_(True)).order_by(Supplier.business_name)
    )
    return list(result.scalars().all())
