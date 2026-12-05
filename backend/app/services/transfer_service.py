"""Traslados de un lote entre bodegas / secciones.

Se solicita (pendiente) y quien recibe lo confirma o lo rechaza. Al confirmar:
- traslado total: el lote cambia de bodega.
- traslado parcial: se descuenta del lote de origen y se suma al lote con el mismo número en la
  bodega destino (si no existe, se crea con el mismo costo y vencimiento).
Cada lado queda como movimiento (traslado_salida / traslado_entrada): el stock total del
laboratorio no cambia y los traslados no cuentan como consumo.
"""

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.inventory import InventoryMovement
from app.models.lab import SectionTransfer
from app.models.lot import Lot
from app.models.product import LabSection, MeasurementUnit, Product, Warehouse
from app.models.user import User
from app.schemas.lab import TransferCreate
from app.services import inventory_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.services.period_service import verificar_periodo_abierto
from app.utils.dates import ahora_utc, hoy_bogota


def _q(v) -> str:
    return f"{float(v):,.2f}".rstrip("0").rstrip(".").replace(",", "_").replace(".", ",").replace("_", ".")


async def _pendiente_del_lote(db: AsyncSession, lot_id: int, excluir: int | None = None) -> float:
    q = select(func.coalesce(func.sum(SectionTransfer.quantity), 0)).where(
        SectionTransfer.lot_id == lot_id, SectionTransfer.status == "pendiente")
    if excluir:
        q = q.where(SectionTransfer.id != excluir)
    return float((await db.execute(q)).scalar_one())


async def _fila(db: AsyncSession, t: SectionTransfer) -> dict:
    lot = await db.get(Lot, t.lot_id)
    product = await db.get(Product, lot.product_id)
    unit = await db.get(MeasurementUnit, product.unit_id) if product.unit_id else None
    wh = {w.id: w.name for w in (await db.execute(select(Warehouse))).scalars()}
    secs = dict((await db.execute(select(LabSection.id, LabSection.name))).all())
    nombres = dict((await db.execute(select(User.id, User.full_name).where(
        User.id.in_([u for u in (t.requested_by, t.confirmed_by) if u])))).all())
    return {
        "id": t.id, "status": t.status, "lot_id": t.lot_id, "lot_number": lot.lot_number,
        "product_id": product.id, "product_name": product.name, "unit": unit.abbreviation if unit else None,
        "expiry_date": lot.expiry_date, "quantity": float(t.quantity), "lot_current_quantity": float(lot.current_quantity),
        "from_warehouse": wh.get(t.from_warehouse_id), "to_warehouse": wh.get(t.to_warehouse_id),
        "from_section": secs.get(t.from_section_id), "to_section": secs.get(t.to_section_id),
        "requested_by": nombres.get(t.requested_by), "confirmed_by": nombres.get(t.confirmed_by),
        "confirmed_at": t.confirmed_at, "rejection_reason": t.rejection_reason, "notes": t.notes,
        "created_at": t.created_at, "destination_lot_id": t.destination_lot_id,
    }


async def listar(db: AsyncSession, status: str | None = None, limit: int = 200) -> list[dict]:
    q = select(SectionTransfer).order_by(SectionTransfer.created_at.desc()).limit(limit)
    if status:
        q = q.where(SectionTransfer.status == status)
    return [await _fila(db, t) for t in (await db.execute(q)).scalars()]


async def solicitar(db: AsyncSession, data: TransferCreate, user_id: uuid.UUID) -> dict:
    lot = await db.get(Lot, data.lot_id)
    if lot is None:
        raise NotFoundError("Lote no encontrado")
    if lot.status not in ("disponible", "cuarentena"):
        raise BusinessRuleError(f"El lote {lot.lot_number} está {lot.status}: no se puede trasladar")
    destino = await db.get(Warehouse, data.to_warehouse_id)
    if destino is None or not destino.is_active:
        raise BusinessRuleError("La bodega destino no existe o está inactiva")
    if data.to_warehouse_id == lot.warehouse_id:
        raise BusinessRuleError("La bodega destino es la misma en la que está el lote")
    if data.to_section_id is not None and await db.get(LabSection, data.to_section_id) is None:
        raise BusinessRuleError("La sección destino no existe")
    comprometido = await _pendiente_del_lote(db, lot.id)
    libre = float(lot.current_quantity) - comprometido
    if data.quantity > libre + 1e-9:
        raise BusinessRuleError(
            f"El lote {lot.lot_number} tiene {_q(lot.current_quantity)} unidades"
            + (f" y {_q(comprometido)} ya están en traslados pendientes" if comprometido else "")
            + f": no se pueden trasladar {_q(data.quantity)}"
        )
    product = await db.get(Product, lot.product_id)
    t = SectionTransfer(
        lot_id=lot.id, from_warehouse_id=lot.warehouse_id, to_warehouse_id=data.to_warehouse_id,
        from_section_id=product.section_id, to_section_id=data.to_section_id, quantity=data.quantity,
        requested_by=user_id, notes=data.notes,
    )
    db.add(t)
    await db.flush()
    origen = await db.get(Warehouse, lot.warehouse_id) if lot.warehouse_id else None
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="section_transfer", entity_id=t.id,
        new_values=data.model_dump(),
        description=(f"{await nombre_usuario(db, user_id)} solicitó trasladar {_q(data.quantity)} de «{product.name}» "
                     f"(lote {lot.lot_number}) de {origen.name if origen else 'sin bodega'} a {destino.name}."),
        event_type="solicitud", target_role="auxiliar", section_id=data.to_section_id,
    )
    return await _fila(db, t)


async def confirmar(db: AsyncSession, transfer_id: int, user_id: uuid.UUID) -> dict:
    await verificar_periodo_abierto(db, hoy_bogota(), "confirmar traslados")
    t = (await db.execute(select(SectionTransfer).where(SectionTransfer.id == transfer_id).with_for_update())).scalar_one_or_none()
    if t is None:
        raise NotFoundError("Traslado no encontrado")
    if t.status != "pendiente":
        raise ConflictError(f"El traslado ya está {t.status}")
    lot = (await db.execute(select(Lot).where(Lot.id == t.lot_id).with_for_update())).scalar_one()
    cantidad = float(t.quantity)
    if cantidad > float(lot.current_quantity) + 1e-9:
        raise BusinessRuleError(
            f"El lote {lot.lot_number} ya solo tiene {_q(lot.current_quantity)} unidades: rechace el traslado o solicite uno nuevo"
        )
    product = await db.get(Product, lot.product_id)

    if abs(cantidad - float(lot.current_quantity)) < 1e-9:
        destino_lot = (await db.execute(select(Lot).where(
            Lot.product_id == lot.product_id, Lot.lot_number == lot.lot_number,
            Lot.warehouse_id == t.to_warehouse_id))).scalar_one_or_none()
        if destino_lot is None:
            # Traslado total: el mismo lote cambia de bodega
            db.add(InventoryMovement(lot_id=lot.id, movement_type="traslado_salida", quantity=cantidad,
                                     unit_cost_at_movement=lot.unit_cost, reason=f"Traslado #{t.id}",
                                     warehouse_id=lot.warehouse_id, created_by=user_id))
            lot.warehouse_id = t.to_warehouse_id
            db.add(InventoryMovement(lot_id=lot.id, movement_type="traslado_entrada", quantity=cantidad,
                                     unit_cost_at_movement=lot.unit_cost, reason=f"Traslado #{t.id}",
                                     warehouse_id=t.to_warehouse_id, created_by=user_id))
            t.destination_lot_id = lot.id
        else:
            await _mover(db, t, lot, destino_lot, cantidad, user_id)
    else:
        destino_lot = (await db.execute(select(Lot).where(
            Lot.product_id == lot.product_id, Lot.lot_number == lot.lot_number,
            Lot.warehouse_id == t.to_warehouse_id))).scalar_one_or_none()
        if destino_lot is None:
            destino_lot = Lot(
                product_id=lot.product_id, lot_number=lot.lot_number, supplier_id=lot.supplier_id,
                warehouse_id=t.to_warehouse_id, initial_quantity=cantidad, current_quantity=0,
                unit_cost=lot.unit_cost, purchase_price=round(cantidad * float(lot.unit_cost), 2),
                invoice_number=lot.invoice_number, manufacture_date=lot.manufacture_date,
                expiry_date=lot.expiry_date, received_date=lot.received_date, status=lot.status,
                certificate_of_analysis=lot.certificate_of_analysis, created_by=user_id,
                notes=f"Creado por el traslado #{t.id} desde el lote #{lot.id}",
            )
            db.add(destino_lot)
            await db.flush()
        await _mover(db, t, lot, destino_lot, cantidad, user_id)

    t.status, t.confirmed_by, t.confirmed_at = "confirmado", user_id, ahora_utc()
    await db.flush()
    wh = {w.id: w.name for w in (await db.execute(select(Warehouse))).scalars()}
    await registrar_auditoria(
        db, user_id=user_id, action="confirm", entity_type="section_transfer", entity_id=t.id,
        old_values={"status": "pendiente"}, new_values={"status": "confirmado", "lote_destino": t.destination_lot_id},
        description=(f"{await nombre_usuario(db, user_id)} confirmó el traslado de {_q(cantidad)} de «{product.name}» "
                     f"(lote {lot.lot_number}) de {wh.get(t.from_warehouse_id, 'sin bodega')} a {wh.get(t.to_warehouse_id)}."),
        event_type="entrega", target_user_id=t.requested_by, section_id=t.to_section_id,
    )
    await inventory_service.refrescar_stock(db)
    return await _fila(db, t)


async def _mover(db: AsyncSession, t: SectionTransfer, origen: Lot, destino: Lot, cantidad: float, user_id) -> None:
    origen.current_quantity = float(origen.current_quantity) - cantidad
    if float(origen.current_quantity) <= 1e-9:
        origen.current_quantity = 0
        if origen.status == "disponible":
            origen.status = "agotado"
    destino.current_quantity = float(destino.current_quantity) + cantidad
    if destino.status == "agotado":
        destino.status = "disponible"
    for lot, tipo, wh in ((origen, "traslado_salida", t.from_warehouse_id), (destino, "traslado_entrada", t.to_warehouse_id)):
        db.add(InventoryMovement(lot_id=lot.id, movement_type=tipo, quantity=cantidad,
                                 unit_cost_at_movement=lot.unit_cost, reason=f"Traslado #{t.id}",
                                 warehouse_id=wh, created_by=user_id))
    t.destination_lot_id = destino.id
    await db.flush()


async def rechazar(db: AsyncSession, transfer_id: int, reason: str, user_id: uuid.UUID) -> dict:
    t = await db.get(SectionTransfer, transfer_id)
    if t is None:
        raise NotFoundError("Traslado no encontrado")
    if t.status != "pendiente":
        raise ConflictError(f"El traslado ya está {t.status}")
    t.status, t.confirmed_by, t.confirmed_at, t.rejection_reason = "rechazado", user_id, ahora_utc(), reason.strip()
    await db.flush()
    lot = await db.get(Lot, t.lot_id)
    product = await db.get(Product, lot.product_id)
    await registrar_auditoria(
        db, user_id=user_id, action="reject", entity_type="section_transfer", entity_id=t.id,
        old_values={"status": "pendiente"}, new_values={"status": "rechazado", "motivo": reason},
        description=(f"{await nombre_usuario(db, user_id)} rechazó el traslado de {_q(t.quantity)} de «{product.name}» "
                     f"(lote {lot.lot_number}). Motivo: {reason.strip()}"),
        event_type="devolucion", target_user_id=t.requested_by, section_id=t.to_section_id,
    )
    return await _fila(db, t)
