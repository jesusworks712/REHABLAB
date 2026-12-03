"""Movimientos de inventario, stock actual y kardex."""

import uuid
from datetime import date, timedelta

from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.inventory import InventoryMovement
from app.models.lot import Lot
from app.models.product import LabSection, Product
from app.schemas.common import Page
from app.schemas.inventory import KardexRow, LotMovementDetail, MovementCreate, MovementResult, StockRow
from app.services.audit_service import registrar_auditoria
from app.services.exceptions import BusinessRuleError, NotFoundError
from app.services.views import mv_current_stock, vw_kardex
from app.utils.dates import inicio_dia_sql

settings = get_settings()

# Llamada a la función SQL que descuenta por FEFO. Los CAST evitan
# ambigüedad de tipos con asyncpg al pasar NULL.
_FEFO_SQL = text(
    """
    SELECT lot_id, lot_number, quantity_consumed, unit_cost, expiry_date
    FROM consume_product_fefo(
        CAST(:product_id AS integer),
        CAST(:quantity AS numeric),
        CAST(:procedure_log_id AS bigint),
        CAST(:user_id AS uuid),
        CAST(:warehouse_id AS integer)
    )
    """
)

# consume_product_fefo() no recibe motivo ni documento. Sus movimientos se
# identifican porque created_at = now() (hora de inicio de ESTA transacción).
_ANOTAR_SALIDA_SQL = text(
    """
    UPDATE inventory_movements
    SET reason = :reason, reference_document = :reference_document
    WHERE created_at = now()
      AND movement_type = 'salida'
      AND procedure_log_id IS NULL
      AND lot_id = ANY(:lot_ids)
    """
)


async def refrescar_stock(db: AsyncSession) -> None:
    """Recalcula mv_current_stock (incluye cambios no confirmados de esta transacción)."""
    await db.execute(text("REFRESH MATERIALIZED VIEW CONCURRENTLY mv_current_stock"))


async def stock_disponible(db: AsyncSession, product_id: int, warehouse_id: int | None) -> float:
    # Mismo criterio que consume_product_fefo(): disponibles y no vencidos por fecha
    query = select(func.coalesce(func.sum(Lot.current_quantity), 0)).where(
        Lot.product_id == product_id,
        Lot.status == "disponible",
        Lot.expiry_date >= func.current_date(),
        Lot.current_quantity > 0,
    )
    if warehouse_id is not None:
        query = query.where(Lot.warehouse_id == warehouse_id)
    return float((await db.execute(query)).scalar_one())


async def consumir_fefo(
    db: AsyncSession,
    product_id: int,
    quantity: float,
    user_id: uuid.UUID | None,
    warehouse_id: int | None = None,
    procedure_log_id: int | None = None,
) -> list[LotMovementDetail]:
    """Descuenta con consume_product_fefo() y devuelve qué lote se usó, cuánto y a qué costo."""
    try:
        rows = (
            await db.execute(
                _FEFO_SQL,
                {
                    "product_id": product_id,
                    "quantity": quantity,
                    "user_id": user_id,
                    "warehouse_id": warehouse_id,
                    "procedure_log_id": procedure_log_id,
                },
            )
        ).mappings().all()
    except DBAPIError as exc:
        # p. ej. RAISE EXCEPTION 'Stock insuficiente...' si otro usuario consumió primero
        raise BusinessRuleError(f"No se pudo descontar el inventario: {exc.orig}") from exc
    return [
        LotMovementDetail(
            lot_id=row["lot_id"],
            lot_number=row["lot_number"],
            quantity=row["quantity_consumed"],
            unit_cost=row["unit_cost"],
            expiry_date=row["expiry_date"],
        )
        for row in rows
    ]


async def _registrar_salida_fefo(
    db: AsyncSession, data: MovementCreate, user_id: uuid.UUID | None
) -> list[LotMovementDetail]:
    assert data.product_id is not None  # garantizado por MovementCreate
    product = await db.get(Product, data.product_id)
    if product is None:
        raise NotFoundError("Producto no encontrado")

    disponible = await stock_disponible(db, data.product_id, data.warehouse_id)
    if disponible < data.quantity:
        raise BusinessRuleError(
            f"Stock insuficiente de {product.name}: hay {disponible:g} disponibles y se pidieron {data.quantity:g}"
        )

    consumos = await consumir_fefo(db, data.product_id, data.quantity, user_id, data.warehouse_id)

    if consumos and (data.reason or data.reference_document):
        await db.execute(
            _ANOTAR_SALIDA_SQL,
            {
                "reason": data.reason,
                "reference_document": data.reference_document,
                "lot_ids": [c.lot_id for c in consumos],
            },
        )
    return consumos


async def _registrar_movimiento_lote(
    db: AsyncSession, data: MovementCreate, user_id: uuid.UUID | None
) -> list[LotMovementDetail]:
    """Entrada, ajuste de entrada o ajuste de salida sobre un lote específico."""
    lot = (
        await db.execute(select(Lot).where(Lot.id == data.lot_id).with_for_update())
    ).scalar_one_or_none()
    if lot is None:
        raise NotFoundError("Lote no encontrado")

    actual = float(lot.current_quantity)
    if data.movement_type == "ajuste_salida":
        if data.quantity > actual:
            raise BusinessRuleError(
                f"El lote {lot.lot_number} solo tiene {actual:g} unidades; no se pueden descontar {data.quantity:g}"
            )
        nueva = actual - data.quantity
    else:
        if lot.status in ("retirado", "vencido"):
            raise BusinessRuleError(f"El lote {lot.lot_number} está {lot.status}; no admite entradas")
        nueva = actual + data.quantity

    lot.current_quantity = nueva
    if nueva <= 0 and lot.status == "disponible":
        lot.status = "agotado"
    elif nueva > 0 and lot.status == "agotado":
        lot.status = "disponible"

    db.add(
        InventoryMovement(
            lot_id=lot.id,
            movement_type=data.movement_type,
            quantity=data.quantity,
            unit_cost_at_movement=lot.unit_cost,
            reason=data.reason,
            reference_document=data.reference_document,
            warehouse_id=data.warehouse_id or lot.warehouse_id,
            created_by=user_id,
        )
    )
    await db.flush()
    return [
        LotMovementDetail(
            lot_id=lot.id,
            lot_number=lot.lot_number,
            quantity=data.quantity,
            unit_cost=lot.unit_cost,
            expiry_date=lot.expiry_date,
        )
    ]


_TIPOS_MOV = {
    "entrada": "una entrada", "salida": "una salida", "ajuste_entrada": "un ajuste positivo",
    "ajuste_salida": "un ajuste negativo (descarte)", "devolucion": "una devolución",
    "traslado_salida": "una salida por traslado", "traslado_entrada": "una entrada por traslado",
}


async def _describir_movimiento(
    db: AsyncSession, data: MovementCreate, detalle: list[LotMovementDetail], user_id: uuid.UUID | None
) -> str:
    """Ej.: "Carolina Muñoz registró un ajuste negativo (descarte) de 10 ml de «Reactivo X» (lote L1).
    Motivo: lote contaminado. Valor perdido: $45.000." """
    from app.services.audit_service import nombre_usuario

    lot = await db.get(Lot, detalle[0].lot_id) if detalle else None
    product = await db.get(Product, data.product_id or (lot.product_id if lot else None)) if (data.product_id or lot) else None
    unidad = ""
    if product and product.unit_id:
        from app.models.product import MeasurementUnit
        u = await db.get(MeasurementUnit, product.unit_id)
        unidad = f" {u.abbreviation}" if u else ""
    lotes = ", ".join(d.lot_number for d in detalle)
    valor = sum(float(d.quantity) * float(d.unit_cost) for d in detalle)
    cantidad = f"{data.quantity:,.2f}".rstrip("0").rstrip(".").replace(",", "_").replace(".", ",").replace("_", ".")
    texto = (f"{await nombre_usuario(db, user_id)} registró {_TIPOS_MOV.get(data.movement_type, data.movement_type)} de "
             f"{cantidad}{unidad} de «{product.name if product else '?'}» (lote {lotes or '—'}).")
    if data.reason:
        texto += f" Motivo: {data.reason.strip()}."
    if data.movement_type == "ajuste_salida":
        texto += f" Valor perdido: ${valor:,.0f}.".replace(",", ".")
    elif data.movement_type in ("entrada", "salida"):
        texto += f" Valor: ${valor:,.0f}.".replace(",", ".")
    return texto


async def registrar_movimiento(
    db: AsyncSession, data: MovementCreate, user_id: uuid.UUID | None
) -> MovementResult:
    """Registra una entrada, salida (FEFO) o ajuste y refresca el stock."""
    from app.services.period_service import verificar_periodo_abierto
    from app.utils.dates import hoy_bogota

    await verificar_periodo_abierto(db, hoy_bogota(), "registrar movimientos de inventario")
    if data.movement_type == "salida":
        detalle = await _registrar_salida_fefo(db, data, user_id)
    else:
        detalle = await _registrar_movimiento_lote(db, data, user_id)

    await registrar_auditoria(
        db,
        user_id=user_id,
        action=data.movement_type,
        entity_type="inventory_movement",
        entity_id=data.lot_id or data.product_id,
        description=await _describir_movimiento(db, data, detalle, user_id),
        new_values={
            **data.model_dump(),
            "lotes": [{"lot_id": d.lot_id, "quantity": d.quantity} for d in detalle],
        },
    )
    await refrescar_stock(db)
    return MovementResult(movement_type=data.movement_type, total_quantity=data.quantity, lots=detalle)


async def obtener_stock_actual(
    db: AsyncSession, product_id: int | None = None, warehouse_id: int | None = None
) -> list[StockRow]:
    """Stock por producto. Sin bodega usa mv_current_stock; con bodega se calcula de los lotes."""
    if warehouse_id is None:
        query = select(mv_current_stock).order_by(mv_current_stock.c.product_name)
        if product_id is not None:
            query = query.where(mv_current_stock.c.product_id == product_id)
        rows = (await db.execute(query)).mappings().all()
        return [StockRow.model_validate(dict(row)) for row in rows]

    disponible = (Lot.status == "disponible") & (Lot.current_quantity > 0)
    total = func.coalesce(func.sum(Lot.current_quantity), 0)
    query = (
        select(
            Product.id.label("product_id"),
            Product.internal_code,
            Product.name.label("product_name"),
            Product.section_id,
            LabSection.name.label("section_name"),
            Product.stock_minimum,
            Product.stock_maximum,
            total.label("total_stock"),
            func.count(Lot.id).label("active_lots"),
            func.min(Lot.expiry_date).label("nearest_expiry"),
            func.coalesce(
                func.sum(Lot.current_quantity * Lot.unit_cost) / func.nullif(total, 0), 0
            ).label("weighted_avg_cost"),
        )
        .join(Lot, (Lot.product_id == Product.id) & disponible & (Lot.warehouse_id == warehouse_id))
        .outerjoin(LabSection, LabSection.id == Product.section_id)
        .where(Product.is_active.is_(True))
        .group_by(Product.id, LabSection.name)
        .order_by(Product.name)
    )
    if product_id is not None:
        query = query.where(Product.id == product_id)
    rows = (await db.execute(query)).mappings().all()
    return [StockRow.model_validate(dict(row)) for row in rows]


async def obtener_kardex(
    db: AsyncSession,
    product_id: int | None = None,
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    movement_type: str | None = None,
    page: int = 1,
    per_page: int = 50,
) -> Page[KardexRow]:
    """Historial de movimientos desde vw_kardex, filtrando por días en hora de Bogotá."""
    if fecha_inicio and fecha_fin and fecha_fin < fecha_inicio:
        raise BusinessRuleError("La fecha final no puede ser anterior a la inicial")

    filters = []
    if product_id is not None:
        filters.append(vw_kardex.c.product_id == product_id)
    if movement_type:
        filters.append(vw_kardex.c.movement_type == movement_type)
    if fecha_inicio:
        filters.append(vw_kardex.c.movement_date >= inicio_dia_sql(fecha_inicio))
    if fecha_fin:
        filters.append(vw_kardex.c.movement_date < inicio_dia_sql(fecha_fin + timedelta(days=1)))

    total = (await db.execute(select(func.count()).select_from(vw_kardex).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(vw_kardex)
            .where(*filters)
            .order_by(vw_kardex.c.movement_date.desc(), vw_kardex.c.movement_id.desc())
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
    ).mappings().all()
    return Page[KardexRow].build([KardexRow.model_validate(dict(r)) for r in rows], total, page, per_page)
