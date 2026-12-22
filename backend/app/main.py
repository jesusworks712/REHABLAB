"""
RehabLab API - Punto de entrada de la aplicación.
Sistema de Gestión de Laboratorio Clínico.
"""

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.api.v1.router import api_router
from app.core.database import AsyncSessionLocal
from app.services import alert_service, contract_service, lot_service
from app.services.audit_service import request_ip, request_user_agent
from app.services.exceptions import ServiceError

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Eventos de inicio y cierre de la aplicación."""
    # Startup
    print(f"🧪 {settings.APP_NAME} v{settings.APP_VERSION} iniciando...")
    if "CHANGE-THIS" in settings.SECRET_KEY:
        print("⚠️  SECRET_KEY tiene el valor por defecto. Genere uno con: openssl rand -hex 32")
        print("   y póngalo en backend/.env como SECRET_KEY=<valor>")
    # Cada paso en su propia transacción: si falla uno, los demás igual quedan guardados.
    # Si la BD no responde, la API arranca igual (POST /lots/check-expiration y /alerts/generate).
    try:
        # Lotes vencidos fuera de FEFO y del stock; contratos vencidos sin nuevos exámenes
        async with AsyncSessionLocal() as db:
            ids = await lot_service.marcar_lotes_vencidos(db)
            contratos = await contract_service.marcar_contratos_vencidos(db)
            await db.commit()
        print(f"🧪 Al iniciar: {len(ids)} lotes y {len(contratos)} contratos marcados como vencidos")
    except Exception as exc:  # noqa: BLE001
        print(f"⚠️  No se pudo revisar vencimientos al iniciar: {exc}")
    try:
        async with AsyncSessionLocal() as db:
            alertas = await alert_service.generar_todas(db)
            await db.commit()
        print(f"🧪 Alertas al iniciar: {sum(r.creadas for r in alertas.values())} nuevas")
    except Exception as exc:  # noqa: BLE001
        print(f"⚠️  No se pudieron generar las alertas al iniciar: {str(exc).splitlines()[0]}")
    yield
    # Shutdown
    print("🧪 RehabLab API cerrando...")


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    description="Sistema Integral de Gestión y Control de Laboratorio Clínico",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # Para que el navegador pueda leer el nombre del archivo de los reportes
    expose_headers=["Content-Disposition"],
)

@app.middleware("http")
async def request_context(request: Request, call_next):
    """Guarda IP y navegador para que audit_log los registre (trazabilidad Res. 3100)."""
    forwarded = request.headers.get("x-forwarded-for")
    ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else None)
    t_ip = request_ip.set(ip)
    t_ua = request_user_agent.set(request.headers.get("user-agent"))
    try:
        return await call_next(request)
    finally:
        request_ip.reset(t_ip)
        request_user_agent.reset(t_ua)


@app.exception_handler(ServiceError)
async def service_error_handler(_: Request, exc: ServiceError) -> JSONResponse:
    """Traduce errores de la capa de services a respuestas HTTP.

    Al lanzarse la excepción, get_db() hace rollback de la transacción.
    """
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})


# Rutas
app.include_router(api_router, prefix=settings.API_PREFIX)


@app.get("/health")
async def health_check():
    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "version": settings.APP_VERSION,
    }
