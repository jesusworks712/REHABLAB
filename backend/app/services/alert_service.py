"""Generación, consulta y resolución de alertas.

La generación es idempotente: se puede ejecutar varias veces al día sin
duplicar alertas. Existe a lo sumo una alerta abierta (activa o leída) por
lote para vencimiento y por producto para stock mínimo; si la situación
empeora se actualiza su severidad, y si deja de aplicar se cierra sola.
"""

import uuid
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.alert import Alert
from app.models.contract import Contract
from app.models.lot import Lot
from app.models.product import MeasurementUnit, Product
from app.schemas.alert import AlertGenerationResult, AlertRead, AlertSummary
from app.schemas.common import Page
from app.services import lot_service
from app.services.audit_service import registrar_auditoria
from app.services.exceptions import ConflictError, NotFoundError
from app.utils.dates import ahora_utc, hoy_bogota

settings = get_settings()

ESTADOS_ABIERTOS = ("activa", "leida")
# info = baja, warning = media, high = alta, critical = crítica
_RANGO_SEVERIDAD = {"info": 0, "warning": 1, "high": 2, "critical": 3}


def _cop(valor: float) -> str:
    """Formato de pesos colombianos: $1.234.567"""
    return "$" + f"{valor:,.0f}".replace(",", ".")


def _severidad_vencimiento(dias: int) -> str:
    """Vencido → crítica; ≤30 días → alta; ≤60 → media; ≤90 → baja."""
    if dias < 0:
        return "critical"
    if dias <= settings.ALERT_EXPIRY_CRITICAL_DAYS:
        return "high"
    if dias <= settings.ALERT_EXPIRY_WARNING_DAYS:
        return "warning"
    return "info"


def texto_vencimiento_lote(
    producto: str, lote: str, vence: date, dias: int, cantidad: float, unidad: str | None, valor: float
) -> tuple[str, str]:
    """Título y mensaje de la alerta de vencimiento de un LOTE (pérdida económica, no INVIMA).

    Cada nivel incluye el valor en pesos del inventario en riesgo: es lo que motiva actuar.
    """
    fecha = vence.strftime("%d/%m/%Y")
    cant = f"{cantidad:g} {unidad or 'unidades'}"
    if dias < 0:
        return (
            _truncar_titulo(f"{producto} — lote {lote} VENCIDO"),
            f"VENCIDO: El lote {lote} venció el {fecha}. Debe descartarse. Pérdida: {_cop(valor)} ({cant}).",
        )
    cuando = "vence HOY" if dias == 0 else f"vence en {dias} {'día' if dias == 1 else 'días'}"
    title = _truncar_titulo(f"{producto} — lote {lote} {cuando}")
    if dias <= settings.ALERT_EXPIRY_CRITICAL_DAYS:
        return title, (
            f"URGENTE: El lote {lote} {cuando} ({fecha}). Valor en riesgo: {_cop(valor)} ({cant}). "
            "Coordinar uso inmediato o descarte."
        )
    if dias <= settings.ALERT_EXPIRY_WARNING_DAYS:
        return title, f"El lote {lote} {cuando} ({fecha}). Quedan {cant} por valor de {_cop(valor)}."
    return title, (
        f"El lote {lote} del producto {producto} {cuando} ({fecha}). Priorizar su uso. "
        f"Valor en riesgo: {_cop(valor)} ({cant})."
    )


async def _alertas_abiertas(db: AsyncSession, alert_type: str, key: str) -> dict[int, Alert]:
    """Alertas abiertas de un tipo, indexadas por lot_id o product_id."""
    result = await db.execute(
        select(Alert).where(Alert.alert_type == alert_type, Alert.status.in_(ESTADOS_ABIERTOS))
    )
    return {getattr(a, key): a for a in result.scalars().all() if getattr(a, key) is not None}


def _truncar_titulo(title: str, maximo: int = 295) -> str:
    return title[:maximo] + "…" if len(title) > maximo else title


def _aplicar(alerta: Alert, severity: str, title: str, message: str) -> bool:
    """Actualiza una alerta existente. Devuelve True si cambió algo."""
    if (alerta.severity, alerta.title, alerta.message) == (severity, title, message):
        return False
    # Si la situación empeoró, una alerta ya leída vuelve a estar activa
    if _RANGO_SEVERIDAD[severity] > _RANGO_SEVERIDAD[alerta.severity] and alerta.status == "leida":
        alerta.status = "activa"
    alerta.severity = severity
    alerta.title = title
    alerta.message = message
    return True


def _cerrar(alerta: Alert, motivo: str) -> None:
    alerta.status = "resuelta"
    alerta.action_taken = motivo
    alerta.resolved_at = ahora_utc()


async def generar_alertas_vencimiento(db: AsyncSession) -> AlertGenerationResult:
    """Alertas para lotes con existencias que vencen en 90 días o menos (o ya vencidos)."""
    hoy = hoy_bogota()
    limite = hoy + timedelta(days=settings.ALERT_EXPIRY_INFO_DAYS)

    result = await db.execute(
        select(Lot, Product.name, MeasurementUnit.abbreviation)
        .join(Product, Product.id == Lot.product_id)
        .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
        .where(
            # 'vencido' incluido: la alerta sigue abierta hasta que el lote se descarte
            Lot.status.in_(("disponible", "cuarentena", "vencido")),
            Lot.current_quantity > 0,
            Lot.expiry_date <= limite,
        )
    )
    abiertas = await _alertas_abiertas(db, "vencimiento_lote", "lot_id")
    creadas = actualizadas = 0
    en_riesgo: set[int] = set()

    for lot, product_name, unidad in result.all():
        en_riesgo.add(lot.id)
        dias = (lot.expiry_date - hoy).days
        severity = _severidad_vencimiento(dias)
        title, message = texto_vencimiento_lote(
            product_name, lot.lot_number, lot.expiry_date, dias,
            float(lot.current_quantity), unidad, float(lot.current_quantity) * float(lot.unit_cost),
        )

        existente = abiertas.get(lot.id)
        if existente is None:
            db.add(
                Alert(
                    alert_type="vencimiento_lote",
                    severity=severity,
                    status="activa",
                    product_id=lot.product_id,
                    lot_id=lot.id,
                    title=title,
                    message=message,
                )
            )
            creadas += 1
        elif _aplicar(existente, severity, title, message):
            actualizadas += 1

    cerradas = 0
    for lot_id, alerta in abiertas.items():
        if lot_id not in en_riesgo:
            _cerrar(alerta, "Cerrada automáticamente: el lote ya no tiene existencias.")
            cerradas += 1

    await db.flush()
    return AlertGenerationResult(creadas=creadas, actualizadas=actualizadas, cerradas=cerradas)


async def generar_alertas_stock_minimo(db: AsyncSession) -> AlertGenerationResult:
    """Alertas para productos cuyo stock ÚTIL está por debajo del mínimo.

    Stock útil = sin lotes vencidos ni que vencen en menos de 30 días (lot_service.DIAS_POR_VENCER):
    100 unidades con 60 vencidas son 40 útiles, no "stock OK".
    """
    existencias = lot_service.existencias_por_producto(hoy_bogota())
    result = await db.execute(
        select(
            Product.id.label("product_id"),
            Product.name.label("product_name"),
            Product.stock_minimum,
            MeasurementUnit.abbreviation.label("unit"),
            func.coalesce(existencias.c.physical, 0).label("physical"),
            func.coalesce(existencias.c.useful, 0).label("useful"),
        )
        .outerjoin(existencias, existencias.c.product_id == Product.id)
        .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
        .where(
            Product.is_active.is_(True),
            Product.stock_minimum > 0,
            func.coalesce(existencias.c.useful, 0) < Product.stock_minimum,
        )
    )
    abiertas = await _alertas_abiertas(db, "stock_minimo", "product_id")
    creadas = actualizadas = 0
    bajo_minimo: set[int] = set()

    for row in result.mappings().all():
        product_id = row["product_id"]
        bajo_minimo.add(product_id)
        util, fisico, minimo = float(row["useful"]), float(row["physical"]), float(row["stock_minimum"])
        unidad = f" {row['unit']}" if row["unit"] else ""
        severity = "critical" if util <= 0 else "high"
        title = _truncar_titulo(
            f"{row['product_name']} — SIN STOCK ÚTIL"
            if util <= 0
            else f"{row['product_name']} — bajo stock mínimo"
        )
        message = f"Stock útil: {util:g}{unidad}. Stock mínimo: {minimo:g}{unidad}. Faltan {minimo - util:g}{unidad} para el mínimo."
        if fisico > util:
            message += (
                f" En bodega hay {fisico:g}{unidad}, pero {fisico - util:g}{unidad} están vencidos "
                f"o vencen en menos de {lot_service.DIAS_POR_VENCER} días."
            )

        existente = abiertas.get(product_id)
        if existente is None:
            db.add(
                Alert(
                    alert_type="stock_minimo",
                    severity=severity,
                    status="activa",
                    product_id=product_id,
                    title=title,
                    message=message,
                )
            )
            creadas += 1
        elif _aplicar(existente, severity, title, message):
            actualizadas += 1

    cerradas = 0
    for product_id, alerta in abiertas.items():
        if product_id not in bajo_minimo:
            _cerrar(alerta, "Cerrada automáticamente: el stock volvió a estar sobre el mínimo.")
            cerradas += 1

    await db.flush()
    return AlertGenerationResult(creadas=creadas, actualizadas=actualizadas, cerradas=cerradas)


async def generar_alertas_invima(db: AsyncSession) -> AlertGenerationResult:
    """Registros INVIMA vencidos o que vencen en 90 días o menos (productos activos).

    También actualiza products.invima_status, que si no se recalcula queda desactualizado.
    """
    from app.services.product_service import calcular_estado_invima  # evita import circular

    hoy = hoy_bogota()
    productos = (
        await db.execute(select(Product).where(Product.is_active.is_(True), Product.invima_registry.is_not(None)))
    ).scalars().all()
    abiertas = await _alertas_abiertas(db, "vencimiento_invima", "product_id")
    creadas = actualizadas = 0
    en_riesgo: set[int] = set()

    for p in productos:
        estado = calcular_estado_invima(p.invima_registry, p.invima_expiry_date, hoy)
        if p.invima_status != estado:
            p.invima_status = estado
        if p.invima_expiry_date is None or p.invima_expiry_date > hoy + timedelta(days=settings.ALERT_EXPIRY_INFO_DAYS):
            continue
        en_riesgo.add(p.id)
        dias = (p.invima_expiry_date - hoy).days
        fecha = p.invima_expiry_date.strftime("%d/%m/%Y")
        severity = _severidad_vencimiento(dias)
        if dias < 0:
            title = _truncar_titulo(f"{p.name} — registro INVIMA VENCIDO")
            message = f"El registro {p.invima_registry} venció el {fecha}. No se debe usar sin registro vigente (Res. 3100 de 2019)."
        else:
            title = _truncar_titulo(f"{p.name} — registro INVIMA vence en {dias} días")
            message = f"El registro {p.invima_registry} vence el {fecha}. Solicita al proveedor la renovación."
        existente = abiertas.get(p.id)
        if existente is None:
            db.add(Alert(alert_type="vencimiento_invima", severity=severity, status="activa", product_id=p.id, title=title, message=message))
            creadas += 1
        elif _aplicar(existente, severity, title, message):
            actualizadas += 1

    cerradas = 0
    for product_id, alerta in abiertas.items():
        if product_id not in en_riesgo:
            _cerrar(alerta, "Cerrada automáticamente: el registro INVIMA se renovó o el producto se desactivó.")
            cerradas += 1
    await db.flush()
    return AlertGenerationResult(creadas=creadas, actualizadas=actualizadas, cerradas=cerradas)


async def generar_alertas_contratos(db: AsyncSession) -> AlertGenerationResult:
    """Contratos activos que vencen en 60 días o menos, y vencidos en los últimos 30 días."""
    hoy = hoy_bogota()
    por_vencer = (Contract.status == "activo") & (Contract.end_date <= hoy + timedelta(days=settings.ALERT_EXPIRY_WARNING_DAYS))
    recien_vencido = (Contract.status == "vencido") & (Contract.end_date >= hoy - timedelta(days=30))
    contratos = (
        await db.execute(select(Contract).where(Contract.end_date.is_not(None), por_vencer | recien_vencido))
    ).scalars().all()
    abiertas = await _alertas_abiertas(db, "vencimiento_contrato", "contract_id")
    creadas = actualizadas = 0
    en_riesgo: set[int] = set()

    for c in contratos:
        en_riesgo.add(c.id)
        dias = (c.end_date - hoy).days
        fecha = c.end_date.strftime("%d/%m/%Y")
        if dias < 0 or c.status == "vencido":
            severity, title = "critical", f"Contrato con {c.entity_name} VENCIDO"
            message = f"El contrato venció el {fecha}. No se pueden registrar exámenes con él hasta renovarlo."
        else:
            severity = "high" if dias <= settings.ALERT_EXPIRY_CRITICAL_DAYS else "warning"
            title = f"Contrato con {c.entity_name} vence en {dias} días"
            message = f"El contrato vence el {fecha}. Inicia la renegociación de tarifas con la EPS."
        existente = abiertas.get(c.id)
        if existente is None:
            db.add(Alert(alert_type="vencimiento_contrato", severity=severity, status="activa", contract_id=c.id, title=title, message=message))
            creadas += 1
        elif _aplicar(existente, severity, title, message):
            actualizadas += 1

    cerradas = 0
    for contract_id, alerta in abiertas.items():
        if contract_id not in en_riesgo:
            _cerrar(alerta, "Cerrada automáticamente: el contrato se renovó o cambió de estado.")
            cerradas += 1
    await db.flush()
    return AlertGenerationResult(creadas=creadas, actualizadas=actualizadas, cerradas=cerradas)


async def generar_todas(db: AsyncSession) -> dict[str, AlertGenerationResult]:
    """Revisa todo: vencimiento de lotes, stock mínimo, INVIMA y contratos."""
    return {
        "vencimiento": await generar_alertas_vencimiento(db),
        "stock_minimo": await generar_alertas_stock_minimo(db),
        "invima": await generar_alertas_invima(db),
        "contratos": await generar_alertas_contratos(db),
    }


async def resumen_alertas(db: AsyncSession) -> AlertSummary:
    """Alertas activas por tipo y severidad (badge del sidebar)."""
    rows = (
        await db.execute(
            select(Alert.alert_type, Alert.severity, func.count(Alert.id))
            .where(Alert.status == "activa")
            .group_by(Alert.alert_type, Alert.severity)
        )
    ).all()
    by_type: dict[str, int] = {}
    by_severity: dict[str, int] = {}
    for alert_type, severity, n in rows:
        by_type[alert_type] = by_type.get(alert_type, 0) + n
        by_severity[severity] = by_severity.get(severity, 0) + n
    return AlertSummary(
        total=sum(by_type.values()), critical=by_severity.get("critical", 0), by_type=by_type, by_severity=by_severity
    )


async def listar_alertas(
    db: AsyncSession,
    tipo: str | None = None,
    estado: str | None = None,
    severity: str | None = None,
    page: int = 1,
    per_page: int = 50,
) -> Page[AlertRead]:
    """Alertas con filtros. Sin `estado` devuelve todas; las críticas primero."""
    filters = []
    if tipo:
        filters.append(Alert.alert_type == tipo)
    if estado:
        filters.append(Alert.status == estado)
    if severity:
        filters.append(Alert.severity == severity)

    total = (await db.execute(select(func.count(Alert.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(Alert, Product.name, Contract.entity_name)
            .outerjoin(Product, Product.id == Alert.product_id)
            .outerjoin(Contract, Contract.id == Alert.contract_id)
            .where(*filters)
            # El ENUM alert_severity está ordenado info < warning < high < critical
            .order_by(Alert.severity.desc(), Alert.created_at.desc())
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
    ).all()
    data = [
        AlertRead.model_validate({**AlertRead.model_validate(a).model_dump(), "product_name": name, "contract_name": entity})
        for a, name, entity in rows
    ]
    return Page[AlertRead].build(data, total, page, per_page)


async def resolver_alerta(db: AsyncSession, alert_id: int, notas: str, user_id: uuid.UUID | None) -> AlertRead:
    """Marca una alerta como resuelta registrando qué se hizo y quién lo hizo."""
    alerta = await db.get(Alert, alert_id)
    if alerta is None:
        raise NotFoundError("Alerta no encontrada")
    if alerta.status == "resuelta":
        raise ConflictError("La alerta ya estaba resuelta")

    old_status = alerta.status
    alerta.status = "resuelta"
    alerta.action_taken = notas.strip()
    alerta.resolved_by = user_id
    alerta.resolved_at = ahora_utc()
    await db.flush()

    await registrar_auditoria(
        db,
        user_id=user_id,
        action="resolve",
        entity_type="alert",
        entity_id=alert_id,
        old_values={"status": old_status},
        new_values={"status": "resuelta", "action_taken": alerta.action_taken},
    )
    product_name = None
    if alerta.product_id is not None:
        product_name = (await db.execute(select(Product.name).where(Product.id == alerta.product_id))).scalar()
    return AlertRead.model_validate({**AlertRead.model_validate(alerta).model_dump(), "product_name": product_name})
