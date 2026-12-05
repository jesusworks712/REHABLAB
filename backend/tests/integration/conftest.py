"""Fixtures de las pruebas de integración: base de desarrollo dentro de una transacción que
SIEMPRE se revierte. Los servicios no hacen commit (lo hace la sesión de cada petición) y sus
savepoints quedan dentro de la transacción de la prueba. Sin base disponible, se omiten."""

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import get_settings


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine(get_settings().DATABASE_URL, poolclass=NullPool)
    try:
        conn = await engine.connect()
    except Exception as e:  # noqa: BLE001
        await engine.dispose()
        pytest.skip(f"Base de datos no disponible: {e}")
    trans = await conn.begin()
    session = AsyncSession(bind=conn, expire_on_commit=False, join_transaction_mode="create_savepoint")
    try:
        yield session
    finally:
        await session.close()
        await trans.rollback()
        await conn.close()
        await engine.dispose()
