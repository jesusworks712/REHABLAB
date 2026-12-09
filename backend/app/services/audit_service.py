"""Registro y consulta de audit_log (trazabilidad exigida por la Resolución 3100 de 2019).

Uso desde cualquier service o endpoint, dentro de la misma transacción:

    await registrar_auditoria(db, user_id=user.id, action="approve", entity_type="purchase_order",
                              entity_id=order.id, description="… aprobó el pedido PO-2026-0003 …")

Si no se pasa `description`, se arma una en español a partir de la acción, la entidad y su
nombre (p. ej. "María del Pilar Pabón modificó el producto «Reactivo de Glucosa» #6."). Así
cualquier endpoint nuevo queda auditado con una sola línea.
"""

import re
import uuid
from contextvars import ContextVar
from datetime import date, datetime, timedelta
from decimal import Decimal
from ipaddress import ip_address
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditLog
from app.models.user import User
from app.schemas.audit import AuditEntry, AuditUser
from app.schemas.common import Page
from app.services.exceptions import BusinessRuleError, ServiceError
from app.utils.dates import inicio_dia_sql

# IP y navegador de la petición en curso (los fija un middleware en app.main)
request_ip: ContextVar[str | None] = ContextVar("request_ip", default=None)
request_user_agent: ContextVar[str | None] = ContextVar("request_user_agent", default=None)


class AuditScopeError(ServiceError):
    status_code = 403


# --- Categorías (filtro de la página y alcance por rol) ---------------------------------------

CATEGORIAS: dict[str, tuple[str, ...]] = {
    "inventario": ("product", "lot", "inventory_movement", "alert", "section_transfer", "bulk_import", "physical_count",
                   "reagent_request", "temperature_log", "supply_notice", "reagent_vigilance"),
    "examenes": ("procedure_log",),
    "kardex": ("kardex_entry", "kardex"),
    "produccion": ("production_import", "ordering_statistic", "reconciliation", "accounting_period"),
    "configuracion": ("lab_equipment", "lab_section", "warehouse", "measurement_unit"),
    "costeo": ("procedure", "procedure_recipe", "overhead_cost", "system_config"),
    "contratos": ("contract", "contract_rate"),
    "pedidos": ("purchase_order", "purchase_invoice", "section_order"),
    "proveedores": ("supplier", "supplier_product", "supplier_incident"),
    "usuarios": ("user",),
    "reportes": ("report",),
}
# None = todo. Los roles que no aparecen no ven la auditoría.
ALCANCE_POR_ROL: dict[str, tuple[str, ...] | None] = {
    "admin": None,
    "auditor": None,
}
ROLES_VER_AUDITORIA = tuple(ALCANCE_POR_ROL)


def categorias_permitidas(role: str) -> list[str]:
    alcance = ALCANCE_POR_ROL.get(role, ())
    return list(CATEGORIAS) if alcance is None else list(alcance)


def categoria_de(entity_type: str) -> str | None:
    return next((c for c, tipos in CATEGORIAS.items() if entity_type in tipos), None)


# --- Descripción automática ---------------------------------------------------------------------

VERBOS = {
    "create": "creó", "update": "modificó", "delete": "eliminó", "deactivate": "desactivó",
    "expire": "marcó como vencido", "resolve": "resolvió", "export": "descargó",
    "submit": "envió a aprobación", "approve": "aprobó", "reject": "rechazó",
    "receive": "registró la recepción de", "cancel": "canceló", "generate": "generó", "deliver": "entregó", "notify": "envió un aviso sobre", "attend": "atendió", "upload": "subió",
    "add_product": "agregó un producto al catálogo de", "remove_product": "quitó un producto del catálogo de",
    "report_incident": "registró un incidente con", "resolve_incident": "resolvió un incidente de",
    "update_incident": "modificó un incidente de",
    "entrada": "registró una entrada en", "salida": "registró una salida de",
    "ajuste_entrada": "registró un ajuste positivo en", "ajuste_salida": "registró un ajuste negativo (descarte) en",
    "devolucion": "registró una devolución en",
    "send": "marcó como enviado", "close_period": "cerró", "reopen_period": "reabrió",
    "void": "anuló", "justify": "justificó", "import": "importó", "confirm": "confirmó",
    "reset_password": "restableció la contraseña de", "calculate": "calculó",
}
ENTIDADES = {
    "product": "el producto", "lot": "el lote", "inventory_movement": "el inventario",
    "procedure_log": "el examen", "procedure": "el procedimiento", "procedure_recipe": "un insumo de la receta",
    "contract": "el contrato", "contract_rate": "la tarifa", "overhead_cost": "el costo indirecto",
    "system_config": "la configuración", "alert": "la alerta", "user": "el usuario", "report": "el reporte",
    "supplier": "el proveedor", "supplier_product": "un producto del catálogo del proveedor",
    "supplier_incident": "un incidente del proveedor", "purchase_order": "el pedido",
    "kardex_entry": "un registro del Kardex", "accounting_period": "el período",
    "production_import": "la producción", "ordering_statistic": "la estadística para pedido",
    "reconciliation": "la conciliación", "section_transfer": "el traslado", "lab_equipment": "el equipo",
    "lab_section": "la sección", "warehouse": "la bodega", "measurement_unit": "la unidad de medida",
    "bulk_import": "una carga masiva", "section_order": "el pedido de sección",
    "reagent_vigilance": "un evento de reactivovigilancia",
}
# Acciones que ya son una frase completa
FRASES = {
    "login": "inició sesión", "logout": "cerró sesión",
    "login_failed": "intentó iniciar sesión con una contraseña incorrecta",
    "change_password": "cambió su contraseña",
}


async def _etiqueta(db: AsyncSession, entity_type: str, entity_id: Any, values: dict | None) -> str | None:
    """Nombre legible del registro afectado (se consulta antes de un borrado)."""
    from app.models.alert import Alert
    from app.models.contract import Contract, ContractProcedureRate
    from app.models.costing import OverheadCost
    from app.models.lot import Lot
    from app.models.procedure import Procedure, ProcedureRecipe
    from app.models.product import Product
    from app.models.purchase import PurchaseOrder
    from app.models.supplier import Supplier

    values = values or {}
    try:
        pk = int(entity_id) if entity_id is not None else None
    except (TypeError, ValueError):
        pk = None

    async def nombre(model, id_, attr="name"):
        obj = await db.get(model, id_) if id_ else None
        return getattr(obj, attr) if obj else None

    if entity_type == "product" and pk:
        n = await nombre(Product, pk)
        return f"«{n}»" if n else None
    if entity_type == "lot" and pk:
        lot = await db.get(Lot, pk)
        if lot:
            return f"{lot.lot_number} de «{await nombre(Product, lot.product_id)}»"
    if entity_type == "procedure" and pk:
        n = await nombre(Procedure, pk)
        return f"«{n}»" if n else None
    if entity_type == "contract" and pk:
        n = await nombre(Contract, pk, "entity_name")
        return n
    if entity_type == "contract_rate":
        rate = await db.get(ContractProcedureRate, pk) if pk else None
        proc_id = rate.procedure_id if rate else values.get("procedure_id")
        contract_id = rate.contract_id if rate else values.get("contract_id")
        proc, contrato = await nombre(Procedure, proc_id), await nombre(Contract, contract_id, "entity_name")
        if proc and contrato:
            return f"de «{proc}» en el contrato {contrato}"
    if entity_type == "procedure_recipe":
        recipe = await db.get(ProcedureRecipe, pk) if pk else None
        proc_id = recipe.procedure_id if recipe else values.get("procedure_id")
        prod_id = recipe.product_id if recipe else values.get("product_id")
        proc, prod = await nombre(Procedure, proc_id), await nombre(Product, prod_id)
        if proc and prod:
            return f"(«{prod}» en «{proc}»)"
    if entity_type == "overhead_cost" and pk:
        n = await nombre(OverheadCost, pk)
        return f"«{n}»" if n else None
    if entity_type == "alert" and pk:
        n = await nombre(Alert, pk, "title")
        return f"«{n}»" if n else None
    if entity_type == "supplier" and pk:
        return await nombre(Supplier, pk, "business_name")
    if entity_type == "purchase_order" and pk:
        return await nombre(PurchaseOrder, pk, "order_number")
    if entity_type == "report":
        return f"«{values['reporte']}»" if values.get("reporte") else None
    if entity_type == "user":
        return values.get("email")
    if entity_type == "system_config":
        return ", ".join(values) or None
    return values.get("name")


async def describir(
    db: AsyncSession, actor: str, action: str, entity_type: str, entity_id: Any, values: dict | None
) -> str:
    if action in FRASES:
        return f"{actor} {FRASES[action]}."
    verbo = VERBOS.get(action, action)
    entidad = ENTIDADES.get(entity_type, entity_type)
    etiqueta = await _etiqueta(db, entity_type, entity_id, values)
    partes = [actor, verbo, entidad, etiqueta]
    if entity_id is not None and entity_type not in ("user", "report", "system_config", "inventory_movement"):
        partes.append(f"#{entity_id}")
    return " ".join(p for p in partes if p) + "."


def _ip_valida(value: str | None) -> str | None:
    """La columna es INET: descartar valores que no sean IP (p. ej. 'testclient')."""
    try:
        return str(ip_address(value)) if value else None
    except ValueError:
        return None


def _jsonable(value: Any) -> Any:
    """Convierte fechas, decimales y UUID (también anidados) a tipos que JSONB acepta."""
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, uuid.UUID):
        return str(value)
    return value


async def nombre_usuario(db: AsyncSession, user_id: uuid.UUID | None) -> str:
    if user_id is None:
        return "Sistema"
    user = await db.get(User, user_id)
    return user.full_name if user else "Usuario desconocido"


async def registrar_auditoria(
    db: AsyncSession,
    *,
    user_id: uuid.UUID | None,
    action: str,
    entity_type: str,
    entity_id: int | str | None,
    old_values: dict[str, Any] | None = None,
    new_values: dict[str, Any] | None = None,
    description: str | None = None,
    event_type: str | None = None,
    target_user_id: uuid.UUID | None = None,
    target_role: str | None = None,
    section_id: int | None = None,
) -> None:
    """Agrega una entrada al log de auditoría dentro de la transacción actual.

    `description`: frase completa en español. Si se omite, se genera automáticamente.
    `event_type` + `target_user_id`/`target_role` (+ `section_id`): solo para interacciones entre
    personas o roles (alimentan el mapa de actividad; ver app/mapa/flujos.py).
    """
    user = await db.get(User, user_id) if user_id else None
    actor = user.full_name if user else ("Usuario desconocido" if user_id else "Sistema")
    if description is None:
        description = await describir(db, actor, action, entity_type, entity_id, new_values or old_values)
    # "S.A.S.." → "S.A.S." cuando un nombre termina en punto
    description = re.sub(r"\.\.(?=\s|$)", ".", description)
    agent = request_user_agent.get()
    db.add(
        AuditLog(
            user_id=user_id,
            user_email=user.email if user else None,
            action=action,
            entity_type=entity_type,
            entity_id=str(entity_id) if entity_id is not None else None,
            description=description,
            old_values=_jsonable(old_values),
            new_values=_jsonable(new_values),
            ip_address=_ip_valida(request_ip.get()),
            user_agent=agent[:500] if agent else None,
            event_type=event_type,
            target_user_id=target_user_id,
            target_role=target_role,
            section_id=section_id,
        )
    )


def _filtros(
    role: str,
    fecha_inicio: date | None,
    fecha_fin: date | None,
    category: str | None,
    entity_type: str | None,
    entity_id: str | None,
    action: str | None,
    user_id: uuid.UUID | None,
    q: str | None,
) -> list:
    """Filtros comunes del listado y del Excel, limitados al alcance del rol."""
    if fecha_inicio and fecha_fin and fecha_fin < fecha_inicio:
        raise BusinessRuleError("La fecha final no puede ser anterior a la inicial")
    permitidas = categorias_permitidas(role)
    if not permitidas:
        raise AuditScopeError("Tu rol no puede consultar la auditoría")
    if category:
        if category not in CATEGORIAS:
            raise BusinessRuleError("Categoría de auditoría desconocida")
        if category not in permitidas:
            raise AuditScopeError("Tu rol no puede ver la auditoría de esta categoría")
    if entity_type and categoria_de(entity_type) not in permitidas:
        raise AuditScopeError("Tu rol no puede ver la auditoría de esta entidad")

    filters = []
    if len(permitidas) < len(CATEGORIAS):
        tipos = [t for c in permitidas for t in CATEGORIAS[c]]
        filters.append(AuditLog.entity_type.in_(tipos))
    if category:
        filters.append(AuditLog.entity_type.in_(CATEGORIAS[category]))
    if fecha_inicio:
        filters.append(AuditLog.created_at >= inicio_dia_sql(fecha_inicio))
    if fecha_fin:
        filters.append(AuditLog.created_at < inicio_dia_sql(fecha_fin + timedelta(days=1)))
    if entity_type:
        filters.append(AuditLog.entity_type == entity_type)
    if entity_id:
        filters.append(AuditLog.entity_id == entity_id)
    if action:
        filters.append(AuditLog.action == action)
    if user_id:
        filters.append(AuditLog.user_id == user_id)
    if q and q.strip():
        texto = q.strip()
        like = "%" + texto.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        # Full-text en español (usa el índice GIN; "pedido" encuentra "pedidos") o, para palabras
        # sin tilde o parciales, coincidencia literal.
        filters.append(
            or_(
                func.to_tsvector("spanish", AuditLog.description).op("@@")(func.websearch_to_tsquery("spanish", texto)),
                AuditLog.description.ilike(like, escape="\\"),
            )
        )
    return filters


def _entry(a: AuditLog, name: str | None) -> AuditEntry:
    return AuditEntry(
        id=a.id,
        created_at=a.created_at,
        user_id=a.user_id,
        user_name=name,
        user_email=a.user_email,
        action=a.action,
        entity_type=a.entity_type,
        entity_id=a.entity_id,
        category=categoria_de(a.entity_type),
        description=a.description,
        old_values=a.old_values,
        new_values=a.new_values,
        ip_address=str(a.ip_address) if a.ip_address else None,
        user_agent=a.user_agent,
    )


async def listar_auditoria(
    db: AsyncSession,
    role: str,
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    category: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    action: str | None = None,
    user_id: uuid.UUID | None = None,
    q: str | None = None,
    page: int = 1,
    per_page: int = 50,
) -> Page[AuditEntry]:
    """Log de auditoría filtrable (fechas en hora de Bogotá), limitado a lo que el rol puede ver."""
    filters = _filtros(role, fecha_inicio, fecha_fin, category, entity_type, entity_id, action, user_id, q)
    total = (await db.execute(select(func.count(AuditLog.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(AuditLog, User.full_name)
            .outerjoin(User, User.id == AuditLog.user_id)
            .where(*filters)
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
    ).all()
    return Page[AuditEntry].build([_entry(a, name) for a, name in rows], total, page, per_page)


async def filas_auditoria(db: AsyncSession, role: str, limite: int = 50_000, **kwargs) -> list[AuditEntry]:
    """Mismo filtro que el listado, sin paginar (para el Excel)."""
    filters = _filtros(role, **kwargs)
    rows = (
        await db.execute(
            select(AuditLog, User.full_name)
            .outerjoin(User, User.id == AuditLog.user_id)
            .where(*filters)
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
            .limit(limite)
        )
    ).all()
    return [_entry(a, name) for a, name in rows]


async def usuarios_auditoria(db: AsyncSession) -> list[AuditUser]:
    """Usuarios para el filtro de la página de auditoría."""
    rows = (await db.execute(select(User.id, User.full_name, User.email).order_by(User.full_name))).all()
    return [AuditUser(id=i, full_name=n, email=e) for i, n, e in rows]
