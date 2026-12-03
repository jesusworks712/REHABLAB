"""
Conexión a la base de datos PostgreSQL con SQLAlchemy async.
"""

from datetime import datetime

from sqlalchemy import DateTime
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase

from app.core.config import get_settings

settings = get_settings()

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.DATABASE_ECHO,
    pool_size=10,
    max_overflow=20,
    pool_pre_ping=True,
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    # Las columnas de fecha-hora del esquema son TIMESTAMPTZ. Sin esto, SQLAlchemy
    # las envía como TIMESTAMP sin zona y PostgreSQL las interpreta en hora de Bogotá (+5 h).
    type_annotation_map = {datetime: DateTime(timezone=True)}


async def get_db() -> AsyncSession:
    """Dependency que provee una sesión de BD para cada request."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()
