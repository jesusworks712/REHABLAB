"""
Configuración central de la aplicación RehabLab.
Variables de entorno y settings globales.
"""

from pydantic_settings import BaseSettings
from functools import lru_cache


class Settings(BaseSettings):
    # App
    APP_NAME: str = "RehabLab API"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = False
    API_PREFIX: str = "/api/v1"

    # Database
    DATABASE_URL: str = "postgresql+asyncpg://vitalab:vitalab_dev@localhost:5432/vitalab_db"
    DATABASE_ECHO: bool = False

    # Auth
    SECRET_KEY: str = "CHANGE-THIS-IN-PRODUCTION-use-openssl-rand-hex-32"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480  # 8 horas laborales

    # CORS
    CORS_ORIGINS: list[str] = ["http://localhost:3000", "http://localhost:5173"]

    # Alertas
    ALERT_EXPIRY_CRITICAL_DAYS: int = 30
    ALERT_EXPIRY_WARNING_DAYS: int = 60
    ALERT_EXPIRY_INFO_DAYS: int = 90

    # Zona horaria
    TIMEZONE: str = "America/Bogota"

    model_config = {
        "env_file": ".env",
        "env_file_encoding": "utf-8",
        "case_sensitive": True,
    }


@lru_cache
def get_settings() -> Settings:
    return Settings()
