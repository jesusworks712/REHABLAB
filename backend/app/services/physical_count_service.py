"""Conteo físico mensual de la bodega y las neveras (migración 012).

Pilar: el conteo es mensual, el último día del mes. Flujo:
1. Se abre un conteo para una bodega o nevera: el sistema toma la foto de los lotes con
   existencias (incluidos los vencidos sin descartar, porque siguen en el estante).
2. Quien cuenta anota la cantidad física de cada lote (vacío = todavía sin contar) y, si hay
   diferencia, la justifica.
3. Al finalizar, todos los lotes deben estar contados. El conteo queda como acta.
4. El inventario NO se corrige solo: admin o coordinador aplica el ajuste de cada diferencia
   con un motivo (ajuste_entrada / ajuste_salida, auditado como cualquier movimiento).

Migración 016 (Dra. Pilar): el conteo mensual incluye lo que tiene cada bacteriólogo. Ese conteo
(`holder_user_id`) toma un renglón por producto con el saldo de su Kardex a la fecha; el ajuste es un
registro en SU Kardex (ingreso o salida, notas «Ajuste conteo CONTEO-n») y no mueve el inventario de
la bodega (lo entregado ya salió de ella).
"""

import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.lab import KardexEntry, PhysicalCount, PhysicalCountItem
from app.models.lot import Lot
from app.models.product import MeasurementUnit, Product, Warehouse
from app.models.user import User
from app.schemas.inventory import MovementCreate
from app.services import inventory_service, kardex_service, kardex_draft_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.services.lot_service import con_existencias
from app.services.period_service import verificar_periodo_abierto
from app.utils.dates import ahora_utc, hoy_bogota


def _cop(v: float) -> str:
    return f"${v:,.0f}".replace(",", ".")


def _q(v) -> str:
    return f"{float(v):,.2f}".rstrip("0").rstrip(".").replace(",", "_").replace(".", ",").replace("_", ".")


def _dif(item: PhysicalCountItem) -> float | None:
    if item.counted_quantity is None:
        return None
    return float(item.counted_quantity) - float(item.system_quantity)


def _resumen(items: list[PhysicalCountItem]) -> dict:
    contados = [i for i in items if i.counted_quantity is not None]
    con_dif = [i for i in contados if abs(_dif(i)) > 1e-9]
    costo = lambda i: float(i.unit_cost or 0)  # noqa: E731
    faltante = sum(-_dif(i) * costo(i) for i in con_dif if _dif(i) < 0)
    sobrante = sum(_dif(i) * costo(i) for i in con_dif if _dif(i) > 0)
    return {
        "items": len(items), "counted": len(contados), "pending": len(items) - len(contados),
        "with_difference": len(con_dif), "adjusted": sum(1 for i in con_dif if i.adjustment_applied),
        "value_system": round(sum(float(i.system_quantity) * costo(i) for i in items)),
        "value_missing": round(faltante), "value_surplus": round(sobrante),
        "value_difference": round(sobrante - faltante),
    }


async def _obtener(db: AsyncSession, count_id: int, bloquear: bool = False) -> PhysicalCount:
    q = select(PhysicalCount).where(PhysicalCount.id == count_id).options(selectinload(PhysicalCount.items))
    if bloquear:
        q = q.with_for_update(of=PhysicalCount)
    conteo = (await db.execute(q.execution_options(populate_existing=True))).scalar_one_or_none()
    if conteo is None:
        raise NotFoundError("Conteo no encontrado")
    return conteo


async def _nombres(db: AsyncSession, ids) -> dict:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(ids)))).all())


async def listar(db: AsyncSession, warehouse_id: int | None = None, status: str | None = None) -> list[dict]:
    q = select(PhysicalCount).options(selectinload(PhysicalCount.items)).order_by(
        PhysicalCount.performed_date.desc(), PhysicalCount.id.desc())
    if warehouse_id:
        q = q.where(PhysicalCount.warehouse_id == warehouse_id)
    if status:
        q = q.where(PhysicalCount.status == status)
    conteos = list((await db.execute(q)).scalars())
    bodegas = dict((await db.execute(select(Warehouse.id, Warehouse.name))).all())
    usuarios = await _nombres(db, [u for c in conteos for u in (c.performed_by, c.holder_user_id)])
    return [{
        "id": c.id, "name": c.name, "warehouse_id": c.warehouse_id,
        "warehouse": bodegas.get(c.warehouse_id) if c.warehouse_id else usuarios.get(c.holder_user_id),
        "holder_user_id": str(c.holder_user_id) if c.holder_user_id else None,
        "performed_date": c.performed_date, "status": c.status, "performed_by": usuarios.get(c.performed_by),
        "closed_at": c.closed_at, "summary": _resumen(c.items),
    } for c in conteos]


async def obtener(db: AsyncSession, count_id: int) -> dict:
    c = await _obtener(db, count_id)
    filas = (await db.execute(
        select(PhysicalCountItem.id, Product.id, Product.internal_code, Product.name, MeasurementUnit.abbreviation,
               Lot.lot_number, Lot.expiry_date, Lot.status, Product.product_type, Product.generic_name)
        .join(Product, Product.id == PhysicalCountItem.product_id)
        .outerjoin(MeasurementUnit, MeasurementUnit.id == Product.unit_id)
        .outerjoin(Lot, Lot.id == PhysicalCountItem.lot_id)
        .where(PhysicalCountItem.physical_inventory_id == count_id)
    )).all()
    info = {f[0]: f for f in filas}
    usuarios = await _nombres(db, [c.performed_by, c.closed_by, c.holder_user_id, *[i.adjusted_by for i in c.items]])
    items = []
    for i in c.items:
        _, pid, code, nombre, unidad, lote, venc, estado_lote, product_type, generic_name = info[i.id]
        dif = _dif(i)
        items.append({
            "id": i.id, "product_id": pid, "product_code": code, "product_name": nombre, "unit": unidad,
            "product_type": product_type, "product_generic_name": generic_name,
            "lot_id": i.lot_id, "lot_number": lote, "expiry_date": venc, "lot_status": estado_lote,
            "system_quantity": float(i.system_quantity),
            "counted_quantity": None if i.counted_quantity is None else float(i.counted_quantity),
            "difference": dif, "unit_cost": float(i.unit_cost or 0),
            "value_difference": None if dif is None else round(dif * float(i.unit_cost or 0)),
            "notes": i.notes, "adjustment_applied": bool(i.adjustment_applied),
            "adjusted_at": i.adjusted_at, "adjusted_by": usuarios.get(i.adjusted_by),
        })
    items.sort(key=lambda x: (x["product_name"] or "", x["expiry_date"] or date.max))
    bodega = await db.get(Warehouse, c.warehouse_id) if c.warehouse_id else None
    return {
        "id": c.id, "name": c.name, "warehouse_id": c.warehouse_id,
        "warehouse": bodega.name if bodega else usuarios.get(c.holder_user_id),
        "holder_user_id": str(c.holder_user_id) if c.holder_user_id else None,
        "performed_date": c.performed_date, "status": c.status, "notes": c.notes,
        "performed_by": usuarios.get(c.performed_by), "closed_at": c.closed_at, "closed_by": usuarios.get(c.closed_by),
        "summary": _resumen(c.items), "items": items,
    }


async def crear(db: AsyncSession, warehouse_id: int | None, fecha: date | None, notas: str | None, user_id: uuid.UUID,
                holder_user_id: uuid.UUID | None = None) -> dict:
    if (warehouse_id is None) == (holder_user_id is None):
        raise BusinessRuleError("Elija una bodega o nevera, o un bacteriólogo")
    if holder_user_id is not None:
        return await _crear_de_bacteriologo(db, holder_user_id, fecha, notas, user_id)
    bodega = await db.get(Warehouse, warehouse_id)
    if bodega is None or not bodega.is_active:
        raise BusinessRuleError("La bodega no existe o está inactiva")
    hoy = hoy_bogota()
    fecha = fecha or hoy
    if fecha > hoy:
        raise BusinessRuleError("La fecha del conteo no puede ser futura")
    await verificar_periodo_abierto(db, fecha, "registrar conteos físicos")
    abierto = (await db.execute(select(PhysicalCount.id).where(
        PhysicalCount.warehouse_id == warehouse_id, PhysicalCount.status == "en_proceso"))).scalar_one_or_none()
    if abierto:
        raise ConflictError(f"{bodega.name} ya tiene un conteo en proceso (#{abierto}): termínelo antes de abrir otro")
    lotes = list((await db.execute(select(Lot).where(Lot.warehouse_id == warehouse_id, *con_existencias())
                                   .order_by(Lot.product_id, Lot.expiry_date))).scalars())
    if not lotes:
        raise BusinessRuleError(f"{bodega.name} no tiene lotes con existencias para contar")

    conteo = PhysicalCount(name=f"Conteo {bodega.name} {fecha:%d/%m/%Y}", warehouse_id=warehouse_id,
                           performed_date=fecha, performed_by=user_id, status="en_proceso", notes=notas)
    db.add(conteo)
    await db.flush()
    for lot in lotes:
        db.add(PhysicalCountItem(physical_inventory_id=conteo.id, product_id=lot.product_id, lot_id=lot.id,
                                 system_quantity=lot.current_quantity, unit_cost=lot.unit_cost))
    await db.flush()
    actor = await nombre_usuario(db, user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="physical_count", entity_id=conteo.id,
        new_values={"warehouse_id": warehouse_id, "performed_date": fecha.isoformat(), "lotes": len(lotes)},
        description=f"{actor} abrió el conteo físico de {bodega.name} del {fecha:%d/%m/%Y} con {len(lotes)} lotes.",
    )
    return await obtener(db, conteo.id)


async def _crear_de_bacteriologo(db: AsyncSession, holder_id: uuid.UUID, fecha: date | None, notas: str | None,
                                 user_id: uuid.UUID) -> dict:
    """Foto de lo que el bacteriólogo tiene según su Kardex: un renglón por producto con saldo ≠ 0."""
    persona = await db.get(User, holder_id)
    if persona is None or persona.role != "bacteriologo":
        raise BusinessRuleError("El conteo por persona es solo para bacteriólogos")
    hoy = hoy_bogota()
    fecha = fecha or hoy
    if fecha > hoy:
        raise BusinessRuleError("La fecha del conteo no puede ser futura")
    await verificar_periodo_abierto(db, fecha, "registrar conteos físicos")
    abierto = (await db.execute(select(PhysicalCount.id).where(
        PhysicalCount.holder_user_id == holder_id, PhysicalCount.status == "en_proceso"))).scalar_one_or_none()
    if abierto:
        raise ConflictError(f"{persona.full_name} ya tiene un conteo en proceso (#{abierto}): termínelo antes de abrir otro")
    saldos = {pid: s for (_u, pid), s in (await kardex_service.saldos_por_persona(
        db, hasta=fecha, user_id=holder_id)).items() if abs(s) > 1e-9}
    if not saldos:
        raise BusinessRuleError(f"El Kardex de {persona.full_name} no tiene saldos a esa fecha: no hay nada que contar")
    costos = dict((await db.execute(
        select(Lot.product_id, Lot.unit_cost).where(Lot.product_id.in_(list(saldos)))
        .distinct(Lot.product_id).order_by(Lot.product_id, Lot.received_date.desc(), Lot.id.desc()))).all())
    conteo = PhysicalCount(name=f"Conteo de {persona.full_name} {fecha:%d/%m/%Y}", holder_user_id=holder_id,
                           performed_date=fecha, performed_by=user_id, status="en_proceso", notes=notas)
    db.add(conteo)
    await db.flush()
    for pid, saldo in saldos.items():
        db.add(PhysicalCountItem(physical_inventory_id=conteo.id, product_id=pid, lot_id=None,
                                 system_quantity=round(saldo, 4), unit_cost=costos.get(pid)))
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="physical_count", entity_id=conteo.id,
        new_values={"holder_user_id": str(holder_id), "performed_date": fecha.isoformat(), "productos": len(saldos)},
        description=(f"{await nombre_usuario(db, user_id)} abrió el conteo de lo que tiene {persona.full_name} "
                     f"el {fecha:%d/%m/%Y} ({len(saldos)} productos según su Kardex)."),
    )
    return await obtener(db, conteo.id)


async def editar(db: AsyncSession, count_id: int, fecha: date | None, notas: str | None, user_id: uuid.UUID) -> dict:
    """Edita fecha y/o observaciones de un conteo en proceso."""
    conteo = await _obtener(db, count_id, bloquear=True)
    if conteo.status != "en_proceso":
        raise BusinessRuleError("No se puede editar un conteo finalizado")
    cambios: dict = {}
    old: dict = {}
    if fecha is not None and fecha != conteo.performed_date:
        if fecha > hoy_bogota():
            raise BusinessRuleError("La fecha del conteo no puede ser futura")
        await verificar_periodo_abierto(db, fecha, "editar conteos físicos")
        old["performed_date"] = conteo.performed_date.isoformat()
        conteo.performed_date = fecha
        cambios["performed_date"] = fecha.isoformat()
    if notas is not None:
        notas_limpias = notas.strip() or None
        if notas_limpias != conteo.notes:
            old["notes"] = conteo.notes
            conteo.notes = notas_limpias
            cambios["notes"] = notas_limpias
    if not cambios:
        return await obtener(db, count_id)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="update", entity_type="physical_count", entity_id=count_id,
        old_values=old, new_values=cambios,
        description=f"{await nombre_usuario(db, user_id)} editó «{conteo.name}»: {', '.join(cambios.keys())}.",
    )
    return await obtener(db, count_id)


async def eliminar(db: AsyncSession, count_id: int, user_id: uuid.UUID) -> None:
    """Elimina un conteo en proceso. No se pueden eliminar conteos finalizados."""
    conteo = await _obtener(db, count_id, bloquear=True)
    if conteo.status != "en_proceso":
        raise BusinessRuleError("No se puede eliminar un conteo finalizado: es un acta oficial")
    nombre = conteo.name
    n_items = len(conteo.items)
    for item in conteo.items:
        await db.delete(item)
    await db.delete(conteo)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="delete", entity_type="physical_count", entity_id=count_id,
        old_values={"name": nombre, "warehouse_id": conteo.warehouse_id,
                    "performed_date": conteo.performed_date.isoformat() if conteo.performed_date else None,
                    "items": n_items},
        description=f"{await nombre_usuario(db, user_id)} eliminó el conteo en proceso «{nombre}» ({n_items} lotes).",
    )


async def guardar(db: AsyncSession, count_id: int, items: list[dict], user_id: uuid.UUID) -> dict:
    """items: [{id, counted_quantity (None = sin contar), notes}]. Solo en conteos en proceso."""
    conteo = await _obtener(db, count_id, bloquear=True)
    if conteo.status != "en_proceso":
        raise BusinessRuleError("El conteo ya está finalizado: no se puede modificar")
    por_id = {i.id: i for i in conteo.items}
    cambios = 0
    for dato in items:
        item = por_id.get(dato["id"])
        if item is None:
            raise NotFoundError(f"El renglón {dato['id']} no pertenece a este conteo")
        cantidad = dato.get("counted_quantity")
        if cantidad is not None and cantidad < 0:
            raise BusinessRuleError("La cantidad contada no puede ser negativa")
        notas = (dato.get("notes") or "").strip() or None
        nueva = None if cantidad is None else round(float(cantidad), 4)
        actual = None if item.counted_quantity is None else float(item.counted_quantity)
        if nueva != actual or notas != item.notes:
            item.counted_quantity, item.notes = nueva, notas
            cambios += 1
    if cambios:
        await db.flush()
        await registrar_auditoria(
            db, user_id=user_id, action="update", entity_type="physical_count", entity_id=conteo.id,
            new_values={"renglones": cambios},
            description=f"{await nombre_usuario(db, user_id)} registró {cambios} cantidades en «{conteo.name}».",
        )
    return await obtener(db, count_id)


async def finalizar(db: AsyncSession, count_id: int, user_id: uuid.UUID) -> dict:
    conteo = await _obtener(db, count_id, bloquear=True)
    if conteo.status != "en_proceso":
        raise BusinessRuleError("El conteo ya está finalizado")
    r = _resumen(conteo.items)
    if r["pending"]:
        raise BusinessRuleError(f"Faltan {r['pending']} lotes por contar (si no hay unidades, anote 0)")
    sin_justificar = [i for i in conteo.items if abs(_dif(i)) > 1e-9 and not i.notes]
    if sin_justificar:
        raise BusinessRuleError(f"{len(sin_justificar)} diferencias no tienen justificación")
    conteo.status, conteo.closed_at, conteo.closed_by = "finalizado", ahora_utc(), user_id
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="close", entity_type="physical_count", entity_id=conteo.id,
        new_values=r,
        description=(f"{await nombre_usuario(db, user_id)} finalizó «{conteo.name}»: {r['items']} lotes, "
                     f"{r['with_difference']} con diferencia (faltante {_cop(r['value_missing'])}, "
                     f"sobrante {_cop(r['value_surplus'])})."),
    )
    result = await obtener(db, count_id)
    # Solo para conteos de bodega/nevera: sincroniza saldos en el Kardex de Bodega
    if conteo.warehouse_id is not None:
        period = conteo.performed_date.strftime("%Y-%m")
        await kardex_draft_service.sincronizar_desde_conteo(db, period, result["items"], user_id, count_name=conteo.name)
        await db.flush()
    return result


async def aplicar_ajuste(db: AsyncSession, item_id: int, motivo: str, user_id: uuid.UUID) -> dict:
    """Corrige el lote por la diferencia del conteo. Nunca automático: lo pide admin/coordinador."""
    item = (await db.execute(select(PhysicalCountItem).where(PhysicalCountItem.id == item_id)
                             .with_for_update())).scalar_one_or_none()
    if item is None:
        raise NotFoundError("Renglón de conteo no encontrado")
    conteo = await db.get(PhysicalCount, item.physical_inventory_id)
    if conteo.status != "finalizado":
        raise BusinessRuleError("Primero finalice el conteo")
    if item.adjustment_applied:
        raise ConflictError("El ajuste de este lote ya se aplicó")
    dif = _dif(item)
    if dif is None or abs(dif) < 1e-9:
        raise BusinessRuleError("Este lote no tiene diferencia")
    if conteo.holder_user_id is not None:
        return await _ajustar_kardex(db, conteo, item, dif, motivo, user_id)
    if item.lot_id is None:
        raise BusinessRuleError("El renglón no tiene lote")
    await inventory_service.registrar_movimiento(db, MovementCreate(
        movement_type="ajuste_entrada" if dif > 0 else "ajuste_salida", quantity=abs(dif), lot_id=item.lot_id,
        reason=f"Conteo físico «{conteo.name}»: {motivo.strip()}", reference_document=f"CONTEO-{conteo.id}",
    ), user_id)
    item.adjustment_applied, item.adjusted_at, item.adjusted_by = True, ahora_utc(), user_id
    await db.flush()
    return await obtener(db, conteo.id)


async def _ajustar_kardex(db: AsyncSession, conteo: PhysicalCount, item: PhysicalCountItem, dif: float,
                          motivo: str, user_id: uuid.UUID) -> dict:
    """Ajuste del conteo de un bacteriólogo: un registro en su Kardex con la fecha del conteo.
    No mueve el inventario de la bodega."""
    await verificar_periodo_abierto(db, conteo.performed_date, "ajustar el Kardex")
    producto = await db.get(Product, item.product_id)
    entry = KardexEntry(
        user_id=conteo.holder_user_id, product_id=item.product_id, lot_id=None, entry_date=conteo.performed_date,
        entry_type="ingreso" if dif > 0 else "salida", quantity=round(abs(dif), 4),
        section_id=producto.section_id if producto else None,
        notes=f"Ajuste conteo CONTEO-{conteo.id}: {motivo.strip()}"[:1000], created_by=user_id,
    )
    db.add(entry)
    await db.flush()
    item.kardex_entry_id = entry.id
    item.adjustment_applied, item.adjusted_at, item.adjusted_by = True, ahora_utc(), user_id
    await db.flush()
    persona = await nombre_usuario(db, conteo.holder_user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="ajuste_entrada" if dif > 0 else "ajuste_salida", entity_type="kardex_entry",
        entity_id=entry.id, new_values={"count_id": conteo.id, "product": producto.name if producto else None,
                                        "difference": dif, "reason": motivo.strip()},
        description=(f"{await nombre_usuario(db, user_id)} ajustó el Kardex de {persona} por el conteo "
                     f"«{conteo.name}»: {producto.name if producto else 'producto'} "
                     f"{'+' if dif > 0 else '−'}{_q(abs(dif))} ({motivo.strip()})."),
    )
    return await obtener(db, conteo.id)

