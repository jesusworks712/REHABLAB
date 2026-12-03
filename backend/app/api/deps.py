"""Dependencias compartidas de la API: usuario autenticado y control de roles."""

import uuid
from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import Depends, HTTPException, status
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
ROLES_DASHBOARD = ("admin", "coordinador", "gerencia")
# Productos y lotes: CRUD solo admin y coordinador; los demás roles los ven.
ROLES_ESCRITURA_CATALOGO = ("admin", "coordinador")
ROLES_ELIMINAR = ("admin", "coordinador")
# Movimientos (entradas, salidas, devoluciones, traslados): admin, coordinador y auxiliar
ROLES_MOVIMIENTOS = ("admin", "coordinador", "auxiliar")
ROLES_ENTRADA_LOTES = ROLES_MOVIMIENTOS
ROLES_AJUSTES = ("admin", "coordinador")
ROLES_VENCIMIENTO = ("admin", "coordinador")
ROLES_COSTEO_ESCRITURA = ("admin", "coordinador")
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
ROLES_VER_PROVEEDORES = ("admin", "coordinador", "compras", "gerencia", "auditor")
ROLES_EDITAR_PROVEEDORES = ("admin", "coordinador", "compras")
ROLES_REGISTRAR_INCIDENTES = ("admin", "coordinador", "compras", "auxiliar")
ROLES_RESOLVER_INCIDENTES = ("admin", "coordinador", "compras")
# Pedidos de compra. Recibir crea lotes y entradas: lo hace quien registra movimientos (auxiliar)
ROLES_VER_PEDIDOS = ("admin", "coordinador", "compras", "gerencia", "auditor", "auxiliar")
ROLES_EDITAR_PEDIDOS = ("admin", "coordinador", "compras")
ROLES_APROBAR_PEDIDOS = ("admin", "coordinador")
ROLES_RECIBIR_PEDIDOS = ROLES_MOVIMIENTOS
ROLES_GESTION_USUARIOS = ("admin",)
# Kardex del bacteriólogo: el bacteriólogo ve el suyo; admin y coordinador, el de todos
ROLES_KARDEX = ("admin", "coordinador", "bacteriologo")
ROLES_KARDEX_SUPERVISION = ("admin", "coordinador")
# Producción del Cubo, estadística para pedido, conciliación y períodos
ROLES_PRODUCCION = ("admin", "coordinador")
ROLES_VER_PRODUCCION = ("admin", "coordinador", "gerencia", "auditor", "compras")
ROLES_PERIODOS = ("admin", "coordinador")
ROLES_REABRIR_PERIODO = ("admin",)
# Configuración (secciones, bodegas, unidades, parámetros) y equipos
ROLES_CONFIGURACION = ("admin", "coordinador")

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


async def sin_bacteriologo(user: User = Depends(get_current_user)) -> User:
    """El bacteriólogo solo usa su Kardex (y /auth): el resto de módulos le responde 403."""
    if user.role == "bacteriologo":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tu rol solo tiene acceso al Kardex personal",
        )
    return user
