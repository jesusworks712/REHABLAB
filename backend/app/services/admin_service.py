"""Administración: usuarios, equipos y configuración (secciones, bodegas, unidades, parámetros)."""

import uuid

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.security import hash_password
from app.models.lab import BacteriologistSection, EquipmentProcedure, LabEquipment
from app.models.procedure import Procedure
from app.models.product import LabSection, MeasurementUnit, Product, Warehouse
from app.models.user import User
from app.schemas.lab import (
    ConfigUpdate, EquipmentWrite, SectionWrite, UnitWrite, UserAdminCreate, UserAdminUpdate, WarehouseWrite,
)
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError

ROLES_TXT = {
    "admin": "Administrador", "coordinador": "Coordinador(a)", "auxiliar": "Auxiliar", "compras": "Compras",
    "gerencia": "Gerencia", "auditor": "Auditor", "bacteriologo": "Bacteriólogo(a)", "estadistica": "Estadística",
    "visor_bodega": "Visor bodega",
}


# --- Usuarios ------------------------------------------------------------------------------------

async def _secciones(db: AsyncSession, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[dict]]:
    out: dict[uuid.UUID, list[dict]] = {u: [] for u in user_ids}
    if not user_ids:
        return out
    for uid, sid, name in (await db.execute(
        select(BacteriologistSection.user_id, LabSection.id, LabSection.name)
        .join(LabSection, LabSection.id == BacteriologistSection.section_id)
        .where(BacteriologistSection.user_id.in_(user_ids)).order_by(LabSection.name)
    )).all():
        out[uid].append({"id": sid, "name": name})
    return out


def _user(u: User, secciones: list[dict]) -> dict:
    return {"id": u.id, "email": u.email, "full_name": u.full_name, "role": u.role, "role_label": ROLES_TXT.get(u.role, u.role),
            "is_active": u.is_active, "last_login": u.last_login, "created_at": u.created_at, "sections": secciones}


async def listar_usuarios(db: AsyncSession) -> list[dict]:
    users = (await db.execute(select(User).order_by(User.is_active.desc(), User.full_name))).scalars().all()
    secs = await _secciones(db, [u.id for u in users])
    return [_user(u, secs[u.id]) for u in users]


async def obtener_usuario(db: AsyncSession, user_id: uuid.UUID) -> dict:
    u = await db.get(User, user_id)
    if u is None:
        raise NotFoundError("Usuario no encontrado")
    return _user(u, (await _secciones(db, [u.id]))[u.id])


async def _asignar_secciones(db: AsyncSession, user: User, section_ids: list[int]) -> list[str]:
    ids = list(dict.fromkeys(section_ids))
    if ids and user.role != "bacteriologo":
        raise BusinessRuleError("Solo a los bacteriólogos se les asignan secciones")
    if ids:
        existentes = dict((await db.execute(select(LabSection.id, LabSection.name).where(LabSection.id.in_(ids)))).all())
        if len(existentes) != len(ids):
            raise BusinessRuleError("Alguna sección seleccionada no existe")
    await db.execute(delete(BacteriologistSection).where(BacteriologistSection.user_id == user.id))
    for i, sid in enumerate(ids):
        db.add(BacteriologistSection(user_id=user.id, section_id=sid, is_primary=i == 0))
    await db.flush()
    return [existentes[s] for s in ids] if ids else []


async def crear_usuario(db: AsyncSession, data: UserAdminCreate, actor_id: uuid.UUID) -> dict:
    if (await db.execute(select(User.id).where(func.lower(User.email) == data.email))).first():
        raise ConflictError(f"Ya existe un usuario con el correo {data.email}")
    u = User(email=data.email, full_name=data.full_name.strip(), role=data.role, is_active=data.is_active,
             password_hash=hash_password(data.password))
    db.add(u)
    await db.flush()
    secciones = await _asignar_secciones(db, u, data.section_ids)
    await registrar_auditoria(
        db, user_id=actor_id, action="create", entity_type="user", entity_id=u.id,
        new_values={"email": u.email, "nombre": u.full_name, "rol": u.role, "secciones": secciones},
        description=(f"{await nombre_usuario(db, actor_id)} creó el usuario {u.full_name} ({u.email}) con rol "
                     f"{ROLES_TXT[u.role].lower()}" + (f" en {', '.join(secciones)}" if secciones else "") + "."),
    )
    return await obtener_usuario(db, u.id)


async def _admins_activos(db: AsyncSession) -> int:
    return (await db.execute(select(func.count()).where(User.role == "admin", User.is_active.is_(True)))).scalar_one()


async def actualizar_usuario(db: AsyncSession, user_id: uuid.UUID, data: UserAdminUpdate, actor_id: uuid.UUID) -> dict:
    u = await db.get(User, user_id)
    if u is None:
        raise NotFoundError("Usuario no encontrado")
    if u.id == actor_id and (data.role != "admin" or not data.is_active):
        raise BusinessRuleError("No puedes quitarte el rol de administrador ni desactivarte a ti mismo")
    if u.role == "admin" and u.is_active and (data.role != "admin" or not data.is_active) and await _admins_activos(db) <= 1:
        raise BusinessRuleError("Debe quedar al menos un administrador activo")
    antes = {"nombre": u.full_name, "rol": u.role, "activo": u.is_active,
             "secciones": [s["name"] for s in (await _secciones(db, [u.id]))[u.id]]}
    u.full_name, u.role, u.is_active = data.full_name.strip(), data.role, data.is_active
    await db.flush()
    secciones = await _asignar_secciones(db, u, data.section_ids if data.role == "bacteriologo" else [])
    despues = {"nombre": u.full_name, "rol": u.role, "activo": u.is_active, "secciones": secciones}
    cambios = [k for k in antes if antes[k] != despues[k]]
    await registrar_auditoria(
        db, user_id=actor_id, action="update" if u.is_active or antes["activo"] is False else "deactivate",
        entity_type="user", entity_id=u.id, old_values=antes, new_values=despues,
        description=(f"{await nombre_usuario(db, actor_id)} modificó el usuario {u.full_name}"
                     + (f" ({', '.join(cambios)})" if cambios else " (sin cambios)")
                     + (f": rol {ROLES_TXT[antes['rol']].lower()} → {ROLES_TXT[u.role].lower()}" if "rol" in cambios else "")
                     + (". Quedó desactivado." if antes["activo"] and not u.is_active else ".")),
    )
    return await obtener_usuario(db, u.id)


async def restablecer_password(db: AsyncSession, user_id: uuid.UUID, new_password: str, actor_id: uuid.UUID) -> None:
    u = await db.get(User, user_id)
    if u is None:
        raise NotFoundError("Usuario no encontrado")
    u.password_hash = hash_password(new_password)
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor_id, action="reset_password", entity_type="user", entity_id=u.id,
        description=f"{await nombre_usuario(db, actor_id)} restableció la contraseña de {u.full_name} ({u.email}).",
    )


# --- Equipos -------------------------------------------------------------------------------------

def _equipo(e: LabEquipment) -> dict:
    return {
        "id": e.id, "section_id": e.section_id, "section": e.section.name if e.section else None, "name": e.name,
        "brand": e.brand, "model": e.model, "serial_number": e.serial_number, "notes": e.notes, "is_active": e.is_active,
        "procedures": [{"id": ep.procedure_id, "cups_code": ep.procedure.cups_code, "name": ep.procedure.name,
                        "is_primary": ep.is_primary} for ep in e.procedures],
    }


_OPC = (selectinload(LabEquipment.section),
        selectinload(LabEquipment.procedures).selectinload(EquipmentProcedure.procedure))


async def listar_equipos(db: AsyncSession, section_id: int | None = None) -> list[dict]:
    q = select(LabEquipment).options(*_OPC).order_by(LabEquipment.is_active.desc(), LabEquipment.name)
    if section_id:
        q = q.where(LabEquipment.section_id == section_id)
    return [_equipo(e) for e in (await db.execute(q)).scalars()]


async def _get_equipo(db: AsyncSession, eq_id: int) -> LabEquipment:
    e = (await db.execute(select(LabEquipment).options(*_OPC).where(LabEquipment.id == eq_id)
                          .execution_options(populate_existing=True))).scalar_one_or_none()
    if e is None:
        raise NotFoundError("Equipo no encontrado")
    return e


async def guardar_equipo(db: AsyncSession, data: EquipmentWrite, actor_id: uuid.UUID, eq_id: int | None = None) -> dict:
    if await db.get(LabSection, data.section_id) is None:
        raise BusinessRuleError("La sección no existe")
    ids = list(dict.fromkeys(data.procedure_ids))
    if ids and len((await db.execute(select(Procedure.id).where(Procedure.id.in_(ids)))).all()) != len(ids):
        raise BusinessRuleError("Algún procedimiento seleccionado no existe")
    campos = data.model_dump(exclude={"procedure_ids"})
    if eq_id is None:
        e = LabEquipment(**campos)
        db.add(e)
        await db.flush()
        antes = None
    else:
        e = await _get_equipo(db, eq_id)
        antes = {**{k: getattr(e, k) for k in campos}, "procedimientos": sorted(ep.procedure_id for ep in e.procedures)}
        for k, v in campos.items():
            setattr(e, k, v)
    await db.execute(delete(EquipmentProcedure).where(EquipmentProcedure.equipment_id == e.id))
    for i, pid in enumerate(ids):
        db.add(EquipmentProcedure(equipment_id=e.id, procedure_id=pid, is_primary=True))
    await db.flush()
    seccion = await db.get(LabSection, data.section_id)
    await registrar_auditoria(
        db, user_id=actor_id, action="create" if eq_id is None else "update", entity_type="lab_equipment",
        entity_id=e.id, old_values=antes, new_values={**campos, "procedimientos": sorted(ids)},
        description=(f"{await nombre_usuario(db, actor_id)} {'registró' if eq_id is None else 'modificó'} el equipo "
                     f"«{e.name}» de {seccion.name} ({len(ids)} procedimientos asociados)."),
    )
    return _equipo(await _get_equipo(db, e.id))


# --- Configuración -------------------------------------------------------------------------------

async def listar_secciones(db: AsyncSession) -> list[dict]:
    nombres = dict((await db.execute(select(User.id, User.full_name))).all())
    productos = dict((await db.execute(select(Product.section_id, func.count()).where(Product.is_active.is_(True))
                                       .group_by(Product.section_id))).all())
    return [{"id": s.id, "name": s.name, "code": s.code, "description": s.description, "is_active": s.is_active,
             "responsible_user_id": s.responsible_user_id, "responsible": nombres.get(s.responsible_user_id),
             "processed_in_lab": s.processed_in_lab, "enterprise_name": s.enterprise_name,
             "tracks_environment": s.tracks_environment,
             "env_temp_min": float(s.env_temp_min) if s.env_temp_min is not None else None,
             "env_temp_max": float(s.env_temp_max) if s.env_temp_max is not None else None,
             "env_humidity_min": float(s.env_humidity_min) if s.env_humidity_min is not None else None,
             "env_humidity_max": float(s.env_humidity_max) if s.env_humidity_max is not None else None,
             "products": productos.get(s.id, 0)}
            for s in (await db.execute(select(LabSection).order_by(LabSection.name))).scalars()]


async def _unico(db: AsyncSession, model, campo, valor, excluir: int | None, texto: str) -> None:
    if valor is None:
        return
    q = select(model.id).where(func.lower(campo) == valor.lower())
    if excluir:
        q = q.where(model.id != excluir)
    if (await db.execute(q)).first():
        raise ConflictError(f"Ya existe {texto} «{valor}»")


async def guardar_seccion(db: AsyncSession, data: SectionWrite, actor_id: uuid.UUID, sec_id: int | None = None) -> dict:
    await _unico(db, LabSection, LabSection.name, data.name, sec_id, "una sección llamada")
    await _unico(db, LabSection, LabSection.code, data.code, sec_id, "una sección con el código")
    if data.responsible_user_id and await db.get(User, data.responsible_user_id) is None:
        raise BusinessRuleError("El responsable no existe")
    res = await _guardar(db, LabSection, sec_id, data.model_dump(), actor_id, "lab_section", "la sección")
    # Los exámenes del área heredan si se procesan aquí o se remiten (pedido y conciliación)
    await db.execute(update(Procedure).where(Procedure.section_id == res["id"])
                     .values(processed_in_lab=data.processed_in_lab))
    return res


async def guardar_bodega(db: AsyncSession, data: WarehouseWrite, actor_id: uuid.UUID, wh_id: int | None = None) -> dict:
    await _unico(db, Warehouse, Warehouse.name, data.name, wh_id, "una bodega llamada")
    if data.temperature_min is not None and data.temperature_max is not None and data.temperature_min > data.temperature_max:
        raise BusinessRuleError("La temperatura mínima no puede ser mayor que la máxima")
    return await _guardar(db, Warehouse, wh_id, data.model_dump(), actor_id, "warehouse", "la bodega")


async def guardar_unidad(db: AsyncSession, data: UnitWrite, actor_id: uuid.UUID, unit_id: int | None = None) -> dict:
    await _unico(db, MeasurementUnit, MeasurementUnit.name, data.name, unit_id, "una unidad llamada")
    await _unico(db, MeasurementUnit, MeasurementUnit.abbreviation, data.abbreviation, unit_id, "una unidad con la abreviatura")
    return await _guardar(db, MeasurementUnit, unit_id, data.model_dump(), actor_id, "measurement_unit", "la unidad de medida")


async def _guardar(db, model, obj_id, valores: dict, actor_id, entity: str, texto: str) -> dict:
    if obj_id is None:
        obj = model(**valores)
        db.add(obj)
        antes = None
    else:
        obj = await db.get(model, obj_id)
        if obj is None:
            raise NotFoundError(f"No se encontró {texto}")
        antes = {k: getattr(obj, k) for k in valores}
        for k, v in valores.items():
            setattr(obj, k, v)
    await db.flush()
    await registrar_auditoria(
        db, user_id=actor_id, action="create" if obj_id is None else "update", entity_type=entity, entity_id=obj.id,
        old_values=antes, new_values=valores,
        description=f"{await nombre_usuario(db, actor_id)} {'creó' if obj_id is None else 'modificó'} {texto} «{obj.name}».",
    )
    return {"id": obj.id, **valores}


# Parámetros editables desde la pantalla de configuración (clave → (etiqueta, tipo))
PARAMETROS = {
    "lab_name": ("Nombre del laboratorio (encabezado de reportes)", "text"),
    "lab_nit": ("NIT del laboratorio", "text"),
    "lab_city": ("Ciudad", "text"),
    "lab_department": ("Departamento", "text"),
    "monthly_exam_volume": ("Exámenes estimados por mes (reparto de costos indirectos)", "int"),
    "alert_expiry_days_critical": ("Días para alerta crítica de vencimiento", "int"),
    "alert_expiry_days_warning": ("Días para alerta media de vencimiento", "int"),
    "alert_expiry_days_info": ("Días para alerta baja de vencimiento", "int"),
    # Cálculo del pedido (Dra. Pilar, dic. 2026)
    "pedido_meses_base": ("Pedido: meses de producción que se promedian", "int"),
    "pedido_margen_seguridad": ("Pedido: porcentaje de seguridad sobre el promedio", "int"),
    "pedido_dias_cobertura": ("Pedido: días que debe alcanzar (1 mes y 1 semana = 37)", "int"),
    "cups_no_procesados": ("CUPS que se remiten y no cuentan en el pedido (separados por coma)", "text"),
    "reactivovigilancia_responsable": ("Responsable de reactivovigilancia", "user"),
}


async def listar_parametros(db: AsyncSession) -> list[dict]:
    from sqlalchemy import text as sql

    rows = dict((await db.execute(sql("SELECT key, value FROM system_config"))).all())
    usuarios = [{"value": str(i), "label": n} for i, n in (await db.execute(
        select(User.id, User.full_name).where(User.is_active.is_(True)).order_by(User.full_name))).all()]
    return [{"key": k, "label": lbl, "type": t, "value": rows.get(k, ""),
             "options": usuarios if t == "user" else None} for k, (lbl, t) in PARAMETROS.items()]


async def actualizar_parametro(db: AsyncSession, key: str, data: ConfigUpdate, actor_id: uuid.UUID) -> dict:
    from sqlalchemy import text as sql

    if key not in PARAMETROS:
        raise NotFoundError("Parámetro no editable")
    etiqueta, tipo = PARAMETROS[key]
    valor = data.value.strip()
    if tipo == "int":
        if not valor.isdigit() or int(valor) <= 0:
            raise BusinessRuleError(f"«{etiqueta}» debe ser un número entero mayor que cero")
    if tipo == "user" and valor:
        try:
            existe = await db.get(User, uuid.UUID(valor))
        except ValueError:
            existe = None
        if existe is None or not existe.is_active:
            raise BusinessRuleError("Escoja un usuario activo")
    anterior = (await db.execute(sql("SELECT value FROM system_config WHERE key = :k"), {"k": key})).scalar_one_or_none()
    await db.execute(sql(
        "INSERT INTO system_config (key, value, updated_by, updated_at) VALUES (:k, :v, :u, now()) "
        "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()"
    ), {"k": key, "v": valor, "u": actor_id})
    await registrar_auditoria(
        db, user_id=actor_id, action="update", entity_type="system_config", entity_id=None,
        old_values={key: anterior}, new_values={key: valor},
        description=f"{await nombre_usuario(db, actor_id)} cambió «{etiqueta}»: {anterior or '—'} → {valor or '—'}.",
    )
    return {"key": key, "label": etiqueta, "type": tipo, "value": valor, "options": None}
