"""Importa el Kardex mensual de bodega de Jair al sistema.

Lógica:
  - preview (confirm=False): muestra qué se crearía/actualizaría sin tocar la BD.
  - import  (confirm=True, replace=False): crea lotes nuevos y movimientos del mes.
  - replace (confirm=True, replace=True): borra los movimientos KARDEX del mes y los recrea.

Referencia de movimientos: 'KARDEX-AAAA-MM' para poder identificarlos y reemplazarlos.

Los productos del Excel se auto-crean si no existen en el catálogo.
"""

from __future__ import annotations

import unicodedata
import uuid
from datetime import date

from app.utils.dates import hoy_bogota

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.inventory import InventoryMovement
from app.models.lot import Lot
from app.models.product import Product
from app.models.supplier import Supplier
from app.services.period_service import verificar_periodo_abierto
from app.utils.kardex_jair_parser import FilaKardex, ResultadoParser

# Mapeo de hoja del Kardex → product_type del catálogo
_HOJA_A_TIPO: dict[str, str] = {
    "DISPOSITIVOS MEDICOS": "insumo",
    "INSUMOS": "insumo",
    "REACTIVOS": "reactivo",
    "MEDICAMENTO": "insumo",
}


# ── helpers ──────────────────────────────────────────────────────────────────

def _norm(s: str) -> str:
    nfkd = unicodedata.normalize("NFKD", s)
    return "".join(c for c in nfkd if not unicodedata.combining(c)).upper().strip()


def _ref(anio: int, mes: int) -> str:
    return f"KARDEX-{anio}-{mes:02d}"


# ── consultas auxiliares ──────────────────────────────────────────────────────

async def _indice_productos(db: AsyncSession) -> dict[str, Product]:
    rows = (await db.execute(select(Product).where(Product.is_active == True))).scalars().all()
    return {_norm(p.name): p for p in rows}


async def _indice_proveedores(db: AsyncSession) -> dict[str, Supplier]:
    rows = (await db.execute(select(Supplier))).scalars().all()
    idx: dict[str, Supplier] = {}
    for s in rows:
        idx[_norm(s.business_name)] = s
    return idx


async def _lote_existente(db: AsyncSession, product_id: int, lot_number: str) -> Lot | None:
    result = await db.execute(
        select(Lot).where(Lot.product_id == product_id, Lot.lot_number == lot_number)
    )
    return result.scalar_one_or_none()


# ── borrar movimientos anteriores del mes ─────────────────────────────────────

async def _borrar_movimientos_mes(db: AsyncSession, anio: int, mes: int, lot_ids: list[int]) -> int:
    if not lot_ids:
        return 0
    ref = _ref(anio, mes)
    result = await db.execute(
        delete(InventoryMovement)
        .where(
            InventoryMovement.reference_document == ref,
            InventoryMovement.lot_id.in_(lot_ids),
        )
        .returning(InventoryMovement.id)
    )
    return len(result.fetchall())


# ── lógica principal ──────────────────────────────────────────────────────────

async def procesar(
    db: AsyncSession,
    parsed: ResultadoParser,
    user_id: uuid.UUID,
    confirm: bool,
    replace: bool,
    period_override: str | None = None,   # "AAAA-MM" opcional
) -> dict:
    """
    Devuelve el resultado del análisis/importación.
    """
    anio, mes = parsed.anio, parsed.mes
    if period_override:
        try:
            anio, mes = int(period_override[:4]), int(period_override[5:7])
        except (ValueError, IndexError):
            pass

    if not anio or not mes:
        return {
            "ok": False,
            "error": "No se detectó mes/año. Usa el parámetro 'period' (AAAA-MM).",
        }

    advertencias = list(parsed.advertencias)
    ref = _ref(anio, mes)

    productos_bd = await _indice_productos(db)
    proveedores_bd = await _indice_proveedores(db)

    filas_ok: list[dict] = []
    filas_error: list[dict] = []
    lotes_a_procesar: list[tuple[FilaKardex, Product]] = []
    productos_nuevos: list[str] = []   # nombres de productos auto-creados

    for fila in parsed.filas:
        prod = productos_bd.get(_norm(fila.nombre))
        if prod is None:
            if confirm:
                # Auto-crear el producto; guardar la hoja original en generic_name
                # para que el borrador del Kardex lo coloque en la pestaña correcta
                prod = Product(
                    name=fila.nombre,
                    invima_registry=fila.invima or None,
                    brand=fila.fabricante or None,
                    product_type=_HOJA_A_TIPO.get(fila.hoja, "insumo"),
                    generic_name=fila.hoja,   # pestaña original del Kardex de Jair
                    is_reagent=(fila.hoja == "REACTIVOS"),
                    is_active=True,
                )
                db.add(prod)
                await db.flush()   # obtener prod.id
                productos_bd[_norm(fila.nombre)] = prod
                productos_nuevos.append(fila.nombre)
            else:
                # En preview indicar que se creará el producto
                lotes_a_procesar.append((fila, None))  # type: ignore[arg-type]
                continue
        lotes_a_procesar.append((fila, prod))

    # -- preview ---------------------------------------------------------------
    if not confirm:
        productos_nuevos_preview: list[str] = []
        for fila, prod in lotes_a_procesar:
            prov = proveedores_bd.get(_norm(fila.proveedor or ""))
            if prod is None:
                # Producto nuevo — se creará al confirmar
                accion = "crear_producto"
                prod_name = fila.nombre
                productos_nuevos_preview.append(fila.nombre)
                lote_existe = False
            else:
                lote_existe = (await _lote_existente(db, prod.id, fila.lote)) is not None
                accion = "actualizar" if lote_existe else "crear"
                prod_name = prod.name

            filas_ok.append({
                "fila": fila.numero_fila,
                "hoja": fila.hoja,
                "producto": prod_name,
                "lote": fila.lote,
                "vencimiento": str(fila.vencimiento),
                "proveedor": prov.business_name if prov else fila.proveedor or "(sin proveedor)",
                "saldo_anterior": fila.saldo_anterior,
                "total_entradas": fila.total_entradas,
                "total_salidas": fila.total_salidas,
                "saldo_final": fila.saldo_final,
                "accion": accion,
                "movimientos": (
                    (1 if fila.total_entradas > 0 else 0) +
                    (1 if fila.total_salidas > 0 else 0)
                ),
            })
        return {
            "tipo": "kardex_bodega",
            "periodo": f"{anio}-{mes:02d}",
            "referencia": ref,
            "replace": replace,
            "summary": {
                "total": len(parsed.filas),
                "ok": len(filas_ok),
                "errors": len(filas_error),
                "lotes_a_crear": sum(1 for r in filas_ok if r["accion"] in ("crear", "crear_producto")),
                "lotes_a_actualizar": sum(1 for r in filas_ok if r["accion"] == "actualizar"),
                "productos_nuevos": len(productos_nuevos_preview),
            },
            "advertencias": advertencias + (
                [f"{len(productos_nuevos_preview)} producto(s) nuevo(s) se crearán automáticamente"]
                if productos_nuevos_preview else []
            ),
            "filas": filas_ok,
            "errores": filas_error,
        }

    # -- confirmar -------------------------------------------------------------
    await verificar_periodo_abierto(db, date(anio, mes, 1), "importar Kardex de bodega")
    lot_ids_procesados: list[int] = []
    lotes_creados = 0
    lotes_actualizados = 0
    movimientos_creados = 0
    movimientos_borrados = 0

    if replace:
        # Recopilar IDs de lotes afectados para borrar sus movimientos
        lot_ids_prev: list[int] = []
        for fila, prod in lotes_a_procesar:
            lote = await _lote_existente(db, prod.id, fila.lote)
            if lote:
                lot_ids_prev.append(lote.id)
        movimientos_borrados = await _borrar_movimientos_mes(db, anio, mes, lot_ids_prev)

    for fila, prod in lotes_a_procesar:
        prov = proveedores_bd.get(_norm(fila.proveedor or ""))
        lote = await _lote_existente(db, prod.id, fila.lote)

        if lote is None:
            # Si no hay nada que registrar, omitir este lote
            if fila.saldo_anterior <= 0 and fila.total_entradas <= 0:
                filas_error.append({
                    "fila": fila.numero_fila,
                    "hoja": fila.hoja,
                    "nombre": fila.nombre,
                    "lote": fila.lote,
                    "error": "Lote omitido: saldo inicial y entradas son 0.",
                })
                continue

            q_inicial = max(fila.saldo_anterior, 0.001)
            # crear lote
            lote = Lot(
                product_id=prod.id,
                lot_number=fila.lote,
                supplier_id=prov.id if prov else None,
                warehouse_id=1,                    # Bodega Principal por defecto
                initial_quantity=q_inicial,
                current_quantity=q_inicial,
                unit_cost=1,                       # costo simbólico; actualizar con factura
                expiry_date=fila.vencimiento,
                status="disponible",
                notes=(
                    f"Stock inicial Kardex {anio}-{mes:02d}. "
                    "Costo pendiente: actualizar con la factura real."
                ),
            )
            db.add(lote)
            await db.flush()

            # Movimiento de apertura si tiene saldo inicial
            if fila.saldo_anterior > 0:
                db.add(InventoryMovement(
                    lot_id=lote.id,
                    movement_type="ajuste_entrada",
                    quantity=fila.saldo_anterior,
                    unit_cost_at_movement=1,
                    reference_document=ref,
                    reason=f"Saldo inicial Kardex {anio}-{mes:02d}",
                    warehouse_id=1,
                    created_by=user_id,
                ))
                movimientos_creados += 1
            lotes_creados += 1
            # cur_qty parte del saldo real (no del q_inicial mínimo)
            lote.current_quantity = fila.saldo_anterior
        else:
            # actualizar campos del lote
            lote.expiry_date = fila.vencimiento
            if prov and not lote.supplier_id:
                lote.supplier_id = prov.id
            if fila.invima:
                prod.invima_registry = fila.invima
            # Corregir la hoja original si aún no estaba guardada
            if not prod.generic_name or prod.generic_name not in {
                "DISPOSITIVOS MEDICOS", "INSUMOS", "REACTIVOS", "MEDICAMENTO"
            }:
                prod.generic_name = fila.hoja
            lotes_actualizados += 1

        await db.flush()
        lot_ids_procesados.append(lote.id)

        cur_qty = float(lote.current_quantity or 0)

        # Movimiento de ENTRADAS del mes (total)
        if fila.total_entradas > 0:
            db.add(InventoryMovement(
                lot_id=lote.id,
                movement_type="entrada",
                quantity=fila.total_entradas,
                unit_cost_at_movement=float(lote.unit_cost),
                reference_document=ref,
                reason=f"Entradas Kardex bodega {anio}-{mes:02d}",
                warehouse_id=1,
                created_by=user_id,
            ))
            movimientos_creados += 1
            cur_qty += fila.total_entradas

        # Movimiento de SALIDAS del mes (total)
        if fila.total_salidas > 0:
            nueva_cant = max(0.0, cur_qty - fila.total_salidas)
            db.add(InventoryMovement(
                lot_id=lote.id,
                movement_type="salida",
                quantity=fila.total_salidas,
                unit_cost_at_movement=float(lote.unit_cost),
                reference_document=ref,
                reason=f"Salidas Kardex bodega {anio}-{mes:02d}",
                warehouse_id=1,
                created_by=user_id,
            ))
            movimientos_creados += 1
            cur_qty = nueva_cant

        lote.current_quantity = cur_qty

        # Ajustar estado del lote
        hoy = hoy_bogota()
        if lote.expiry_date < hoy:
            lote.status = "vencido"
        elif lote.current_quantity <= 0:
            lote.status = "agotado"
        else:
            lote.status = "disponible"


    return {
        "ok": True,
        "tipo": "kardex_bodega",
        "periodo": f"{anio}-{mes:02d}",
        "referencia": ref,
        "replace": replace,
        "summary": {
            "total": len(parsed.filas),
            "productos_creados": len(productos_nuevos),
            "lotes_creados": lotes_creados,
            "lotes_actualizados": lotes_actualizados,
            "movimientos_creados": movimientos_creados,
            "movimientos_borrados": movimientos_borrados if replace else 0,
            "errors": len(filas_error),
        },
        "advertencias": advertencias + (
            [f"Se crearon {len(productos_nuevos)} producto(s) nuevos: {', '.join(productos_nuevos[:5])}"
             + ("..." if len(productos_nuevos) > 5 else "")]
            if productos_nuevos else []
        ),
        "errores": filas_error,
    }
