"""Dependencias compartidas de la API: usuario autenticado y control de roles."""

import uuid
from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import decode_access_token, oauth2_scheme
from app.models.user import User

# Igual que oauth2_scheme pero sin error si no viene token (para /auth/register)
_optional_oauth2 = OAuth2PasswordBearer(tokenUrl=f"{get_settings().API_PREFIX}/auth/login", auto_error=False)

# Roles definidos en el ENUM user_role de database/schema.sql. Matriz completa en CLAUDE.md.
# El bacteriólogo solo usa su Kardex: router.py bloquea el resto de módulos con `sin_bacteriologo`.
ROLES_DASHBOARD = ("admin", "coordinador", "gerencia", "auxiliar", "estadistica")
# Productos y lotes: CRUD solo admin y coordinador; los demás roles los ven.
ROLES_ESCRITURA_CATALOGO = ("admin", "coordinador", "auxiliar")
ROLES_EDITAR_PRODUCTO = ("admin", "coordinador", "auxiliar")
ROLES_ELIMINAR = ("admin", "coordinador")
# Movimientos (entradas, salidas, devoluciones, traslados): admin, coordinador y auxiliar
ROLES_MOVIMIENTOS = ("admin", "coordinador", "auxiliar")
ROLES_ENTRADA_LOTES = ROLES_MOVIMIENTOS
# Conteo físico: lo registra quien mueve inventario y Elizabeth (estadística), que cuenta con
# Jair cada mes (entrevista a bodega, dic. 2026); el ajuste lo aplica admin o coordinador
ROLES_CONTEO_FISICO = ROLES_MOVIMIENTOS  # Elizabeth ayuda a contar, pero en el sistema registra Jair
ROLES_AJUSTAR_CONTEO = ("admin", "coordinador")
ROLES_AJUSTES = ("admin", "coordinador")
ROLES_VENCIMIENTO = ("admin", "coordinador")
ROLES_COSTEO_ESCRITURA = ("admin", "coordinador")
ROLES_RECETAS = ("admin", "coordinador", "auxiliar")
# Información financiera (salarios, márgenes, rentabilidad por EPS): no la ve todo el personal
ROLES_FINANZAS = ("admin", "coordinador", "gerencia", "auditor")
ROLES_VER_COSTOS_INDIRECTOS = ROLES_FINANZAS
# Contratos: el auxiliar no los ve (solo la lista de activos para registrar exámenes)
ROLES_VER_CONTRATOS = ("admin", "coordinador", "compras", "gerencia", "auditor")
# Reportes: todos para admin, coordinador, gerencia y auditor; compras, los de abastecimiento
ROLES_REPORTES = ("admin", "coordinador", "gerencia", "auditor")
ROLES_REPORTES_COMPRAS = ROLES_REPORTES + ("compras",)
# Reportes de trazabilidad para auditorías de habilitación
ROLES_AUDITORIA = ROLES_REPORTES
# Página y exportación del log de auditoría
ROLES_VER_AUDITORIA = ("admin", "auditor")
ROLES_REGISTRO_EXAMENES = ("admin", "coordinador", "auxiliar")
# Historial de exámenes: el auxiliar solo ve los que él registró (lo filtra el endpoint)
ROLES_HISTORIAL_EXAMENES = ("admin", "coordinador", "gerencia", "auditor", "auxiliar")
ROLES_GESTION_ALERTAS = ("admin", "coordinador", "compras", "auxiliar")
# Proveedores
ROLES_VER_PROVEEDORES = ("admin", "coordinador", "compras", "gerencia", "auditor", "estadistica", "auxiliar")
ROLES_EDITAR_PROVEEDORES = ("admin", "coordinador", "compras", "auxiliar")
ROLES_REGISTRAR_INCIDENTES = ("admin", "coordinador", "compras", "auxiliar")
ROLES_RESOLVER_INCIDENTES = ("admin", "coordinador", "compras")
# Pedidos de compra. Recibir crea lotes y entradas: lo hace quien registra movimientos (auxiliar)
ROLES_VER_PEDIDOS = ("admin", "coordinador", "compras", "gerencia", "auditor", "auxiliar", "estadistica", "bacteriologo")
# estadistica (Elizabeth) arma los pedidos en borrador; aprobarlos sigue siendo de admin y coordinación
ROLES_EDITAR_PEDIDOS = ("admin", "coordinador", "compras", "estadistica", "auxiliar")
ROLES_APROBAR_PEDIDOS = ("admin", "coordinador")
ROLES_RECIBIR_PEDIDOS = ROLES_MOVIMIENTOS
ROLES_GESTION_USUARIOS = ("admin",)
# Kardex del bacteriólogo: el bacteriólogo ve el suyo; admin y coordinador, el de todos
ROLES_KARDEX = ("admin", "coordinador", "bacteriologo")
ROLES_KARDEX_SUPERVISION = ("admin", "coordinador")
# Dra. Pilar (dic. 2026): la bodega (Jair) CONSULTA el Kardex de los bacteriólogos, sin modificarlo
ROLES_KARDEX_LECTURA = ROLES_KARDEX + ("auxiliar",)
ROLES_KARDEX_VER_TODOS = ROLES_KARDEX_SUPERVISION + ("auxiliar",)
# Producción del Cubo, estadística para pedido, conciliación y períodos
ROLES_PRODUCCION = ("admin", "coordinador")
ROLES_VER_PRODUCCION = ("admin", "coordinador", "gerencia", "auditor", "compras", "estadistica")
# Estadística de pedido, portafolio y plan de compras: además la bodega y los bacteriólogos (solo consulta)
ROLES_VER_ESTADISTICA = ROLES_VER_PRODUCCION + ("auxiliar", "bacteriologo")
# Informes de estadística de Enterprise (Elizabeth: rol estadistica, migración 009)
ROLES_IMPORTAR_ENTERPRISE = ("admin", "coordinador", "estadistica")
# Calcular la estadística de pedido por reactivo (base del pedido sugerido)
ROLES_CALCULAR_ESTADISTICA = ("admin", "coordinador", "estadistica")
ROLES_PERIODOS = ("admin", "coordinador")
ROLES_REABRIR_PERIODO = ("admin",)
# Configuración (secciones, bodegas, unidades, parámetros) y equipos
ROLES_CONFIGURACION = ("admin", "coordinador")
# Pedido mensual por sección (migración 016): lo arma el bacteriólogo (sus secciones) o coordinación,
# lo revisa coordinación, lo consolida en pedidos de compra estadística o coordinación; lo consultan
# además la bodega, compras, gerencia y auditoría
ROLES_PEDIDO_SECCION = ("admin", "coordinador", "bacteriologo")
ROLES_VER_PEDIDO_SECCION = ROLES_PEDIDO_SECCION + ("auxiliar", "estadistica", "compras", "gerencia", "auditor")
ROLES_REVISAR_PEDIDO_SECCION = ("admin", "coordinador", "auxiliar")
ROLES_CONSOLIDAR_PEDIDO_SECCION = ("admin", "coordinador", "estadistica")
# Reactivovigilancia (016): registran quienes detectan; gestionan admin, coordinación y la responsable
# configurada (vigilance_service.puede_gestionar); ven además gerencia y auditoría
ROLES_REGISTRAR_VIGILANCIA = ("admin", "coordinador", "bacteriologo", "auxiliar")
ROLES_VER_VIGILANCIA = ROLES_REGISTRAR_VIGILANCIA + ("gerencia", "auditor")

# Todos los roles (ENUM user_role) y los que ven el inventario (todos menos el bacteriólogo,
# que solo usa su Kardex: ver sin_bacteriologo)
TODOS_LOS_ROLES = ("admin", "coordinador", "auxiliar", "compras", "gerencia", "auditor", "bacteriologo", "estadistica", "visor_bodega")
ROLES_VER_INVENTARIO = tuple(r for r in TODOS_LOS_ROLES if r not in ("bacteriologo", "visor_bodega"))
# Mapa del sistema: roles y flujos + actividad. Con nombres de persona solo admin y auditor;
# coordinación y gerencia lo ven agregado por rol; el auxiliar (bodega) solo sus flujos.
ROLES_MAPA = ("admin", "coordinador", "gerencia", "auditor", "auxiliar")
ROLES_MAPA_PERSONAS = ("admin", "auditor")
# Solicitudes de reactivos a la bodega (014): pide el bacteriólogo (admin y coordinación también
# pueden, a nombre propio); entrega o rechaza la bodega (quien mueve inventario); además las ven
# gerencia y auditoría. El bacteriólogo solo ve las suyas.
ROLES_SOLICITAR_REACTIVOS = ("admin", "coordinador", "bacteriologo")
ROLES_ENTREGAR_REACTIVOS = ROLES_MOVIMIENTOS
ROLES_VER_SOLICITUDES = ("admin", "coordinador", "auxiliar", "bacteriologo", "gerencia", "auditor")
# Temperaturas de neveras (014): las toma la bodega; corrige admin o coordinación; las ven todos
# los que ven inventario (habilitación: auditoría); visor_bodega solo lectura
ROLES_TEMPERATURAS = ROLES_MOVIMIENTOS
ROLES_VER_TEMPERATURAS = ROLES_VER_INVENTARIO + ("visor_bodega",)
ROLES_KARDEX_BODEGA_LEER = ROLES_MOVIMIENTOS + ("visor_bodega",)
ROLES_CORREGIR_TEMPERATURA = ("admin", "coordinador")
# Avisos (migración 015): el bacteriólogo avisa a la bodega que algo se acaba; la bodega avisa a
# coordinación y estadística que hace falta pedir. Destinos por tipo en notice_service.DESTINOS.
ROLES_AVISAR_AGOTARSE = ("admin", "coordinador", "bacteriologo")
ROLES_AVISAR_FALTANTE = ROLES_MOVIMIENTOS
ROLES_VER_AVISOS = ("admin", "coordinador", "auxiliar", "bacteriologo", "estadistica", "compras")
# Facturas que sube la bodega: las ven quienes ven pedidos
ROLES_SUBIR_FACTURAS = ROLES_MOVIMIENTOS
ROLES_VER_FACTURAS = ROLES_VER_PEDIDOS

async def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Valida el JWT y devuelve el usuario activo que hace la petición."""
    payload = decode_access_token(token)
    try:
        user_id = uuid.UUID(str(payload.get("sub")))
    except ValueError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token inválido")

    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario no encontrado o desactivado",
        )
    return user


async def get_optional_user(
    token: str | None = Depends(_optional_oauth2),
    db: AsyncSession = Depends(get_db),
) -> User | None:
    """Usuario del token si viene uno; None si no hay token. Un token inválido sí es error."""
    if token is None:
        return None
    return await get_current_user(token, db)


def require_roles(*roles: str) -> Callable[..., Coroutine[Any, Any, User]]:
    """Dependencia que exige que el usuario tenga uno de los roles indicados."""

    async def checker(user: User = Depends(get_current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tu rol no tiene permiso para esta acción",
            )
        return user

    return checker


# Rutas de routers con sin_bacteriologo que el bacteriólogo sí puede consultar (Dra. Pilar, dic. 2026)
RUTAS_BACTERIOLOGO = (
    "/api/v1/production/statistics",
    "/api/v1/enterprise/statistics/",
    "/api/v1/products/sections",
    "/api/v1/purchase-orders",   # bacteriólogo puede ver pedidos (GET)
)

RUTAS_VISOR_BODEGA = (
    "/api/v1/temperatures",
    "/api/v1/bulk/warehouse-kardex",
)


async def sin_bacteriologo(request: Request, user: User = Depends(get_current_user)) -> User:
    """El bacteriólogo usa su Kardex, solicitudes, avisos, pedido de su sección, reactivovigilancia y la
    consulta de la estadística (RUTAS_BACTERIOLOGO); el visor de bodega solo ve temperaturas y el Kardex
    de bodega; el resto de módulos les responde 403."""
    if user.role == "bacteriologo" and not (
        request.method == "GET" and request.url.path.startswith(RUTAS_BACTERIOLOGO)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tu rol solo tiene acceso al Kardex personal",
        )
    if user.role == "visor_bodega" and not (
        request.method == "GET" and request.url.path.startswith(RUTAS_VISOR_BODEGA)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tu rol solo tiene acceso a temperaturas y al Kardex de bodega",
        )
    return user
