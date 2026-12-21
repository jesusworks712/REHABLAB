"""Proveedores: ficha, catálogo de productos que manejan, incidentes y calificación.

Calificación (1 a 5): parte de 5 y resta por cada incidente de los últimos 12 meses según su
severidad (baja 0,25 · media 0,5 · alta 1 · crítica 2); los incidentes ya resueltos restan la
mitad. Mínimo 1. Nivel: bueno ≥ 4, regular ≥ 2,5, malo < 2,5.
"""

import uuid
from datetime import timedelta

from sqlalchemy import case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lab import IncidentType
from app.models.lot import Lot
from app.models.product import MeasurementUnit, Product
from app.models.purchase import PurchaseOrder, PurchaseOrderItem
from app.models.supplier import IncidentEvidence, Supplier, SupplierIncident, SupplierProduct
from app.models.user import User
from app.schemas.common import Page
from app.schemas.supplier import (
    IncidentCreate,
    IncidentRead,
    IncidentTypeGroup,
    IncidentTypeRead,
    IncidentUpdate,
    Rating,
    SupplierBase,
    SupplierDetail,
    SupplierListItem,
    SupplierOrderRow,
    SupplierProductRead,
    SupplierProductWrite,
    SupplierStats,
    SupplierWrite,
)
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.utils.dates import ahora_utc

PESO_SEVERIDAD = {"baja": 0.25, "media": 0.5, "alta": 1.0, "critica": 2.0}
TIPOS_INCIDENTE = {
    "entrega_tardia": "entrega tardía", "producto_danado": "producto dañado",
    "cantidad_incorrecta": "cantidad incorrecta", "producto_vencido": "producto vencido", "otro": "otro",
    # Criterios de evaluación (migración 006; tipo Oportunidad / Calidad)
    "oportunidad_entrega": "oportunidad: cumplimiento de entrega",
    "cantidad_entrega": "oportunidad: cumplimiento de cantidad",
    "mantenimiento_preventivo": "oportunidad: mantenimiento",
    "condiciones_transporte": "calidad: condiciones de transporte",
    "calidad_insumos": "calidad: calidad del insumo",
    "calidad_lote_produccion": "calidad: control de calidad del lote",
    "asesoria_control_calidad": "asesoría en control de calidad",
    "oportunidad_resultados": "oportunidad en resultados",
    "facturacion": "facturación",
}
SEVERIDADES = {"baja": "baja", "media": "media", "alta": "alta", "critica": "crítica"}
ESTADOS_ABIERTOS = ("borrador", "pendiente_aprobacion", "aprobado", "parcialmente_recibido")
ESTADOS_COMPROMETIDOS = ("aprobado", "parcialmente_recibido", "recibido")


def nivel(score: float) -> str:
    return "bueno" if score >= 4 else "regular" if score >= 2.5 else "malo"


def _penalizacion():
    """Expresión SQL: puntos que resta cada incidente de los últimos 12 meses."""
    peso = case(*((SupplierIncident.severity == k, v) for k, v in PESO_SEVERIDAD.items()), else_=0.5)
    return func.coalesce(
        func.sum(case((SupplierIncident.resolved_at.is_(None), peso), else_=peso / 2)), 0
    )


async def calificaciones(db: AsyncSession, supplier_ids: list[int] | None = None) -> dict[int, Rating]:
    """Calificación por proveedor (los que no tienen incidentes quedan en 5)."""
    desde = ahora_utc() - timedelta(days=365)
    query = (
        select(SupplierIncident.supplier_id, _penalizacion(), func.count(SupplierIncident.id))
        .where(SupplierIncident.created_at >= desde)
        .group_by(SupplierIncident.supplier_id)
    )
    if supplier_ids is not None:
        query = query.where(SupplierIncident.supplier_id.in_(supplier_ids))
    result: dict[int, Rating] = {}
    for sid, puntos, n in (await db.execute(query)).all():
        score = round(max(1.0, 5 - float(puntos)), 1)
        result[sid] = Rating(score=score, level=nivel(score), incidents_12m=n)
    return result


def calificacion(ratings: dict[int, Rating], supplier_id: int) -> Rating:
    return ratings.get(supplier_id) or Rating(score=5.0, level="bueno", incidents_12m=0)


async def _get(db: AsyncSession, supplier_id: int) -> Supplier:
    supplier = await db.get(Supplier, supplier_id)
    if supplier is None:
        raise NotFoundError("Proveedor no encontrado")
    return supplier


# --- Listado y detalle ---------------------------------------------------------------------------

async def listar_proveedores(
    db: AsyncSession, search: str | None = None, active: bool | None = True, page: int = 1, per_page: int = 25
) -> Page[SupplierListItem]:
    filters = []
    if active is not None:
        filters.append(Supplier.is_active.is_(active))
    if search and search.strip():
        like = f"%{search.strip()}%"
        filters.append(or_(Supplier.business_name.ilike(like), Supplier.trade_name.ilike(like),
                           Supplier.contact_name.ilike(like), Supplier.code.ilike(like), Supplier.nit.ilike(like)))

    productos = (
        select(SupplierProduct.supplier_id, func.count().label("n"))
        .group_by(SupplierProduct.supplier_id).subquery()
    )
    incidentes = (
        select(SupplierIncident.supplier_id, func.count().label("n"))
        .where(SupplierIncident.resolved_at.is_(None))
        .group_by(SupplierIncident.supplier_id).subquery()
    )
    pedidos = (
        select(PurchaseOrder.supplier_id, func.count().label("n"))
        .where(PurchaseOrder.status != "cancelado")
        .group_by(PurchaseOrder.supplier_id).subquery()
    )
    total = (await db.execute(select(func.count(Supplier.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(Supplier, func.coalesce(productos.c.n, 0), func.coalesce(incidentes.c.n, 0),
                   func.coalesce(pedidos.c.n, 0))
            .outerjoin(productos, productos.c.supplier_id == Supplier.id)
            .outerjoin(incidentes, incidentes.c.supplier_id == Supplier.id)
            .outerjoin(pedidos, pedidos.c.supplier_id == Supplier.id)
            .where(*filters)
            .order_by(Supplier.business_name)
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
    ).all()
    ratings = await calificaciones(db, [s.id for s, *_ in rows])
    data = [
        SupplierListItem(
            **SupplierBase.model_validate(s).model_dump(),
            products_count=np, open_incidents=ni, orders_count=no, rating=calificacion(ratings, s.id),
        )
        for s, np, ni, no in rows
    ]
    return Page[SupplierListItem].build(data, total, page, per_page)


async def productos_del_proveedor(db: AsyncSession, supplier_id: int) -> list[SupplierProductRead]:
    rows = (
        await db.execute(
            select(SupplierProduct, Product.name, Product.internal_code, Product.presentation,
                   MeasurementUnit.abbreviation)
            .join(Product, Product.id == SupplierProduct.product_id)
            .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
            .where(SupplierProduct.supplier_id == supplier_id)
            .order_by(Product.name)
        )
    ).all()
    return [
        SupplierProductRead(
            id=sp.id, supplier_id=sp.supplier_id, product_id=sp.product_id, product_name=name,
            internal_code=code, unit=unit, presentation=presentation, supplier_sku=sp.supplier_sku,
            unit_price=float(sp.unit_price) if sp.unit_price is not None else None,
            lead_time_days=sp.lead_time_days, notes=sp.notes, updated_at=sp.updated_at,
        )
        for sp, name, code, presentation, unit in rows
    ]


async def _nombres(db: AsyncSession, ids: set[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(ids)))).all())


async def listar_incidentes(db: AsyncSession, supplier_id: int | None = None, incident_id: int | None = None) -> list[IncidentRead]:
    query = (
        select(SupplierIncident, Supplier.business_name, PurchaseOrder.order_number, Lot.lot_number, IncidentType)
        .join(Supplier, Supplier.id == SupplierIncident.supplier_id)
        .outerjoin(IncidentType, IncidentType.id == SupplierIncident.incident_type_id)
        .outerjoin(PurchaseOrder, PurchaseOrder.id == SupplierIncident.order_id)
        .outerjoin(Lot, Lot.id == SupplierIncident.lot_id)
        .order_by(SupplierIncident.resolved_at.is_not(None), SupplierIncident.created_at.desc())
    )
    if supplier_id is not None:
        query = query.where(SupplierIncident.supplier_id == supplier_id)
    if incident_id is not None:
        query = query.where(SupplierIncident.id == incident_id)
    rows = (await db.execute(query)).all()
    nombres = await _nombres(db, {i.reported_by for i, *_ in rows} | {i.resolved_by for i, *_ in rows})
    inc_ids = [i.id for i, *_ in rows]
    ev_counts: dict[int, int] = {}
    ev_files: dict[int, list[dict]] = {}
    if inc_ids:
        ev_rows = (await db.execute(
            select(IncidentEvidence.id, IncidentEvidence.incident_id, IncidentEvidence.file_name,
                   IncidentEvidence.content_type, IncidentEvidence.size_bytes, IncidentEvidence.caption,
                   IncidentEvidence.uploaded_at)
            .where(IncidentEvidence.incident_id.in_(inc_ids))
            .order_by(IncidentEvidence.uploaded_at)
        )).all()
        for e in ev_rows:
            ev_counts[e.incident_id] = ev_counts.get(e.incident_id, 0) + 1
            ev_files.setdefault(e.incident_id, []).append({
                "id": e.id, "file_name": e.file_name, "content_type": e.content_type,
                "size_bytes": e.size_bytes, "caption": e.caption, "uploaded_at": e.uploaded_at,
            })
    return [
        IncidentRead(
            id=i.id, supplier_id=i.supplier_id, supplier_name=sname, order_id=i.order_id, order_number=onum,
            lot_id=i.lot_id, lot_number=lnum, incident_type=i.incident_type,
            incident_type_id=i.incident_type_id, incident_type_code=t.code if t else None,
            incident_type_name=t.sub_criterion if t else None, incident_category=t.category if t else None,
            severity=i.severity,
            description=i.description, evidence=i.evidence, corrective_action=i.corrective_action,
            due_date=i.due_date, responsible=i.responsible, resolution=i.resolution, resolved_at=i.resolved_at,
            resolved_by_name=nombres.get(i.resolved_by), reported_by_name=nombres.get(i.reported_by),
            created_at=i.created_at, evidence_count=ev_counts.get(i.id, 0),
            evidence_files=ev_files.get(i.id, []),
        )
        for i, sname, onum, lnum, t in rows
    ]


async def obtener_proveedor(db: AsyncSession, supplier_id: int) -> SupplierDetail:
    supplier = await _get(db, supplier_id)
    productos = await productos_del_proveedor(db, supplier_id)
    incidentes = await listar_incidentes(db, supplier_id)

    items = (
        select(PurchaseOrderItem.order_id, func.count().label("n"))
        .group_by(PurchaseOrderItem.order_id).subquery()
    )
    pedidos = (
        await db.execute(
            select(PurchaseOrder, func.coalesce(items.c.n, 0))
            .outerjoin(items, items.c.order_id == PurchaseOrder.id)
            .where(PurchaseOrder.supplier_id == supplier_id)
            .order_by(PurchaseOrder.created_at.desc())
        )
    ).all()
    orders = [
        SupplierOrderRow(
            id=o.id, order_number=o.order_number, status=o.status, created_at=o.created_at, items_count=n,
            total=float(o.total), expected_delivery=o.expected_delivery, received_at=o.received_at,
        )
        for o, n in pedidos
    ]
    entregas = [
        (o.received_at - o.approved_at).total_seconds() / 86400
        for o, _ in pedidos
        if o.status == "recibido" and o.received_at and o.approved_at
    ]
    rating = calificacion(await calificaciones(db, [supplier_id]), supplier_id)
    stats = SupplierStats(
        total_orders=sum(1 for o in orders if o.status != "cancelado"),
        open_orders=sum(1 for o in orders if o.status in ESTADOS_ABIERTOS),
        received_orders=sum(1 for o in orders if o.status == "recibido"),
        total_amount=sum(o.total for o in orders if o.status in ESTADOS_COMPROMETIDOS),
        avg_delivery_days=round(sum(entregas) / len(entregas), 1) if entregas else None,
        incidents_total=len(incidentes),
        incidents_open=sum(1 for i in incidentes if i.resolved_at is None),
        rating=rating,
    )
    return SupplierDetail(
        **SupplierBase.model_validate(supplier).model_dump(),
        products=productos, orders=orders, incidents=incidentes, stats=stats,
    )


# --- Crear / editar ------------------------------------------------------------------------------

async def _validar_unicos(db: AsyncSession, data: SupplierWrite, supplier_id: int | None = None) -> None:
    query = select(Supplier.id).where(func.upper(Supplier.code) == data.code)
    if supplier_id:
        query = query.where(Supplier.id != supplier_id)
    if (await db.execute(query)).first():
        raise ConflictError(f"Ya existe un proveedor con el código {data.code}")
    if data.nit:
        query = select(Supplier.id).where(Supplier.nit == data.nit)
        if supplier_id:
            query = query.where(Supplier.id != supplier_id)
        if (await db.execute(query)).first():
            raise ConflictError(f"Ya existe un proveedor con el NIT {data.nit}")


async def crear_proveedor(db: AsyncSession, data: SupplierWrite, user_id: uuid.UUID) -> SupplierDetail:
    await _validar_unicos(db, data)
    supplier = Supplier(**data.model_dump())
    db.add(supplier)
    await db.flush()
    actor = await nombre_usuario(db, user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="supplier", entity_id=supplier.id,
        new_values=data.model_dump(),
        description=f"{actor} creó el proveedor {supplier.business_name} ({supplier.code}).",
    )
    return await obtener_proveedor(db, supplier.id)


async def desactivar_proveedor(db: AsyncSession, supplier_id: int, user_id: uuid.UUID) -> None:
    """Borrado lógico: pone is_active=False. No elimina datos históricos."""
    supplier = await _get(db, supplier_id)
    if not supplier.is_active:
        return
    supplier.is_active = False
    await db.flush()
    actor = await nombre_usuario(db, user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="deactivate", entity_type="supplier", entity_id=supplier_id,
        old_values={"is_active": True}, new_values={"is_active": False},
        description=f"{actor} desactivó el proveedor {supplier.business_name} ({supplier.code}).",
    )


async def actualizar_proveedor(db: AsyncSession, supplier_id: int, data: SupplierWrite, user_id: uuid.UUID) -> SupplierDetail:
    supplier = await _get(db, supplier_id)
    await _validar_unicos(db, data, supplier_id)
    nuevos = data.model_dump()
    antes = {k: getattr(supplier, k) for k in nuevos}
    cambios_old = {k: v for k, v in antes.items() if v != nuevos[k]}
    for key, value in nuevos.items():
        setattr(supplier, key, value)
    await db.flush()
    if cambios_old:
        actor = await nombre_usuario(db, user_id)
        accion = "deactivate" if cambios_old.get("is_active") is True and not data.is_active else "update"
        verbo = "desactivó" if accion == "deactivate" else "modificó"
        await registrar_auditoria(
            db, user_id=user_id, action=accion, entity_type="supplier", entity_id=supplier_id,
            old_values=cambios_old, new_values={k: nuevos[k] for k in cambios_old},
            description=f"{actor} {verbo} el proveedor {supplier.business_name} ({supplier.code}). "
                        f"Campos: {', '.join(cambios_old)}.",
        )
    return await obtener_proveedor(db, supplier_id)


# --- Catálogo de productos ----------------------------------------------------------------------

async def agregar_producto(
    db: AsyncSession, supplier_id: int, data: SupplierProductWrite, user_id: uuid.UUID
) -> SupplierProductRead:
    """Agrega el producto al catálogo del proveedor; si ya estaba, actualiza precio y plazo."""
    supplier = await _get(db, supplier_id)
    product = await db.get(Product, data.product_id)
    if product is None or not product.is_active:
        raise NotFoundError("Producto no encontrado o inactivo")
    existente = (
        await db.execute(
            select(SupplierProduct).where(
                SupplierProduct.supplier_id == supplier_id, SupplierProduct.product_id == data.product_id
            )
        )
    ).scalar_one_or_none()
    valores = data.model_dump(exclude={"product_id"})
    old = None
    if existente:
        old = {k: getattr(existente, k) for k in valores}
        for k, v in valores.items():
            setattr(existente, k, v)
        sp = existente
    else:
        sp = SupplierProduct(supplier_id=supplier_id, product_id=data.product_id, **valores)
        db.add(sp)
    try:
        await db.flush()
    except IntegrityError:
        raise ConflictError("El producto ya está en el catálogo de este proveedor")
    actor = await nombre_usuario(db, user_id)
    precio = f" a ${data.unit_price:,.0f}".replace(",", ".") if data.unit_price else ""
    verbo = "actualizó" if existente else "agregó"
    await registrar_auditoria(
        db, user_id=user_id, action="update" if existente else "add_product", entity_type="supplier",
        entity_id=supplier_id, old_values=old, new_values={"product_id": data.product_id, **valores},
        description=f"{actor} {verbo} «{product.name}»{precio} en el catálogo del proveedor {supplier.business_name}.",
    )
    return next(p for p in await productos_del_proveedor(db, supplier_id) if p.product_id == data.product_id)


async def quitar_producto(db: AsyncSession, supplier_id: int, product_id: int, user_id: uuid.UUID) -> None:
    supplier = await _get(db, supplier_id)
    sp = (
        await db.execute(
            select(SupplierProduct).where(
                SupplierProduct.supplier_id == supplier_id, SupplierProduct.product_id == product_id
            )
        )
    ).scalar_one_or_none()
    if sp is None:
        raise NotFoundError("El producto no está en el catálogo de este proveedor")
    product = await db.get(Product, product_id)
    actor = await nombre_usuario(db, user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="remove_product", entity_type="supplier", entity_id=supplier_id,
        old_values={"product_id": product_id, "unit_price": sp.unit_price, "lead_time_days": sp.lead_time_days},
        description=f"{actor} quitó «{product.name if product else product_id}» del catálogo del proveedor "
                    f"{supplier.business_name}.",
    )
    await db.delete(sp)
    await db.flush()


# --- Incidentes ---------------------------------------------------------------------------------

ORDEN_CATEGORIAS = {"Oportunidad": 0, "Calidad": 1, "Ninguno": 2}


async def tipos_incidente(db: AsyncSession) -> list[IncidentTypeGroup]:
    """Catálogo de incidentes activo agrupado por categoría (Oportunidad, Calidad, Ninguno)."""
    tipos = (await db.execute(
        select(IncidentType).where(IncidentType.is_active.is_(True)).order_by(IncidentType.code)
    )).scalars().all()
    grupos: dict[str, list[IncidentTypeRead]] = {}
    for t in tipos:
        grupos.setdefault(t.category, []).append(IncidentTypeRead.model_validate(t))
    return [IncidentTypeGroup(category=c, types=ts)
            for c, ts in sorted(grupos.items(), key=lambda g: ORDEN_CATEGORIAS.get(g[0], 9))]

async def registrar_incidente(
    db: AsyncSession, supplier_id: int, data: IncidentCreate, user_id: uuid.UUID
) -> IncidentRead:
    supplier = await _get(db, supplier_id)
    tipo = await db.get(IncidentType, data.incident_type_id)
    if tipo is None or not tipo.is_active:
        raise BusinessRuleError("El tipo de incidente no existe en el catálogo")
    if tipo.category == "Ninguno":
        raise BusinessRuleError(f"{tipo.code} («{tipo.sub_criterion}») no es un incidente: elige un tipo de Oportunidad o Calidad")
    detalle = ""
    if data.order_id is not None:
        order = await db.get(PurchaseOrder, data.order_id)
        if order is None or order.supplier_id != supplier_id:
            raise BusinessRuleError("El pedido indicado no es de este proveedor")
        detalle = f" sobre el pedido {order.order_number}"
    if data.lot_id is not None:
        lot = await db.get(Lot, data.lot_id)
        if lot is None:
            raise BusinessRuleError("El lote indicado no existe")
        if lot.supplier_id not in (None, supplier_id):
            raise BusinessRuleError("El lote indicado es de otro proveedor")
        detalle += f" (lote {lot.lot_number})"
    incident = SupplierIncident(
        supplier_id=supplier_id, reported_by=user_id, incident_type=tipo.category.lower(), **data.model_dump()
    )
    db.add(incident)
    await db.flush()
    actor = await nombre_usuario(db, user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="report_incident", entity_type="supplier", entity_id=supplier_id,
        new_values={"incident_id": incident.id, "codigo_incidente": tipo.code, **data.model_dump(mode="json")},
        description=f"{actor} registró un incidente {tipo.code} ({tipo.category}: {tipo.sub_criterion}) "
                    f"(severidad {SEVERIDADES[data.severity]}) con el proveedor {supplier.business_name}{detalle}: "
                    f"{data.description[:200]}",
        event_type="incidente", target_role="coordinador",
    )
    return (await listar_incidentes(db, incident_id=incident.id))[0]


async def actualizar_incidente(
    db: AsyncSession, supplier_id: int, incident_id: int, data: IncidentUpdate, user_id: uuid.UUID
) -> IncidentRead:
    incident = await db.get(SupplierIncident, incident_id)
    if incident is None or incident.supplier_id != supplier_id:
        raise NotFoundError("Incidente no encontrado")
    supplier = await _get(db, supplier_id)
    old = {"severity": incident.severity, "description": incident.description,
           "resolution": incident.resolution, "resuelto": incident.resolved_at is not None}

    if data.severity:
        incident.severity = data.severity
    if data.description:
        incident.description = data.description
    if data.resolution is not None:
        incident.resolution = data.resolution
    # Resolver: explícito o al escribir una resolución en un incidente abierto
    resolver = data.resolved if data.resolved is not None else (data.resolution is not None and incident.resolved_at is None)
    if resolver and incident.resolved_at is None:
        if not incident.resolution:
            raise BusinessRuleError("Escribe cómo se resolvió el incidente")
        incident.resolved_at = ahora_utc()
        incident.resolved_by = user_id
    elif data.resolved is False:
        incident.resolved_at = None
        incident.resolved_by = None
    await db.flush()

    new = {"severity": incident.severity, "description": incident.description,
           "resolution": incident.resolution, "resuelto": incident.resolved_at is not None}
    cambios = {k: v for k, v in new.items() if v != old[k]}
    if cambios:
        actor = await nombre_usuario(db, user_id)
        resuelto_ahora = new["resuelto"] and not old["resuelto"]
        accion = "resolve_incident" if resuelto_ahora else "update_incident"
        texto = (f"{actor} resolvió el incidente #{incident_id} del proveedor {supplier.business_name}: {incident.resolution}"
                 if resuelto_ahora else f"{actor} modificó el incidente #{incident_id} del proveedor {supplier.business_name}.")
        await registrar_auditoria(
            db, user_id=user_id, action=accion, entity_type="supplier", entity_id=supplier_id,
            old_values={k: old[k] for k in cambios}, new_values={"incident_id": incident_id, **cambios},
            description=texto[:1000],
            **({"event_type": "resolucion", "target_user_id": incident.reported_by} if resuelto_ahora else {}),
        )
    return (await listar_incidentes(db, incident_id=incident_id))[0]


# --- Evidencia de incidentes (fotos/archivos, migración 019) ---

_EVIDENCE_TYPES = {"application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
_MAX_EVIDENCE_BYTES = 10 * 1024 * 1024


async def _get_incident(db: AsyncSession, supplier_id: int, incident_id: int) -> SupplierIncident:
    inc = await db.get(SupplierIncident, incident_id)
    if inc is None or inc.supplier_id != supplier_id:
        raise NotFoundError("Incidente no encontrado")
    return inc


async def subir_evidencia(db: AsyncSession, supplier_id: int, incident_id: int, *, content: bytes,
                          file_name: str, content_type: str | None, caption: str | None,
                          user_id: uuid.UUID) -> dict:
    inc = await _get_incident(db, supplier_id, incident_id)
    tipo = (content_type or "").split(";")[0].strip().lower()
    if tipo not in _EVIDENCE_TYPES:
        raise BusinessRuleError("Suba la evidencia en PDF o como foto (JPG, PNG o WEBP)")
    if not content:
        raise BusinessRuleError("El archivo está vacío")
    if len(content) > _MAX_EVIDENCE_BYTES:
        raise BusinessRuleError("El archivo pesa más de 10 MB")
    nombre = (file_name or f"evidencia{_EVIDENCE_TYPES[tipo]}").replace("\\", "/").split("/")[-1][:255]
    ev = IncidentEvidence(
        incident_id=incident_id, file_name=nombre, content_type=tipo, size_bytes=len(content),
        content=content, caption=(caption or "").strip() or None, uploaded_by=user_id,
    )
    db.add(ev)
    await db.flush()
    supplier = await db.get(Supplier, supplier_id)
    actor = await nombre_usuario(db, user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="upload", entity_type="supplier", entity_id=supplier_id,
        new_values={"incident_id": incident_id, "archivo": nombre, "bytes": len(content)},
        description=f"{actor} adjuntó evidencia «{nombre}» al incidente #{incident_id} de {supplier.business_name}",
    )
    return {"id": ev.id, "incident_id": incident_id, "file_name": nombre, "content_type": tipo,
            "size_bytes": len(content), "caption": ev.caption, "uploaded_by": actor, "uploaded_at": ev.uploaded_at}


async def listar_evidencia(db: AsyncSession, supplier_id: int, incident_id: int) -> list[dict]:
    await _get_incident(db, supplier_id, incident_id)
    rows = list((await db.scalars(
        select(IncidentEvidence).where(IncidentEvidence.incident_id == incident_id)
        .order_by(IncidentEvidence.uploaded_at)
    )).all())
    uids = {e.uploaded_by for e in rows}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all()) if uids else {}
    return [{"id": e.id, "incident_id": e.incident_id, "file_name": e.file_name, "content_type": e.content_type,
             "size_bytes": e.size_bytes, "caption": e.caption, "uploaded_by": nombres.get(e.uploaded_by),
             "uploaded_at": e.uploaded_at} for e in rows]


async def descargar_evidencia(db: AsyncSession, supplier_id: int, incident_id: int,
                              evidence_id: int) -> tuple[bytes, str, str]:
    await _get_incident(db, supplier_id, incident_id)
    ev = await db.get(IncidentEvidence, evidence_id)
    if ev is None or ev.incident_id != incident_id:
        raise NotFoundError("Evidencia no encontrada")
    content = await db.scalar(select(IncidentEvidence.content).where(IncidentEvidence.id == ev.id))
    return content, ev.content_type, ev.file_name
