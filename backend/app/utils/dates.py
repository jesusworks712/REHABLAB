"""Utilidades de fecha en la zona horaria del laboratorio (America/Bogota)."""

from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import DateTime, String, cast, func
from sqlalchemy.sql.elements import ColumnElement

from app.core.config import get_settings

TZ_NAME = get_settings().TIMEZONE
LAB_TZ = ZoneInfo(TZ_NAME)


def ahora_utc() -> datetime:
    return datetime.now(timezone.utc)


def hoy_bogota() -> date:
    """Fecha calendario actual en Popayán, independiente de la zona del servidor."""
    return datetime.now(LAB_TZ).date()


def inicio_dia_sql(dia: date) -> ColumnElement:
    """Instante (timestamptz, en SQL) en que empieza `dia` en la hora del laboratorio."""
    return func.timezone(cast(TZ_NAME, String), cast(datetime.combine(dia, time.min), DateTime(timezone=False)))


def mes_local_sql(col: ColumnElement) -> ColumnElement:
    """Primer día del mes (hora del laboratorio) de una columna timestamptz, para agrupar."""
    return func.date_trunc("month", func.timezone(cast(TZ_NAME, String), col))


def inicio_mes(dia: date, meses_atras: int = 0) -> date:
    """Primer día del mes de `dia`, retrocediendo `meses_atras` meses."""
    total = dia.year * 12 + (dia.month - 1) - meses_atras
    return date(total // 12, total % 12 + 1, 1)
