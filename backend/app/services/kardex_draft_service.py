"""Gestiona los borradores del Kardex digital de bodega (migración 017).

Un borrador almacena las filas que Jair ha llenado en la app para un mes dado.
Cuando confirma, se llama a kardex_jair_service.procesar() con los datos del borrador.
"""

from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lab import WarehouseKardexDraft
from app.models.lot import Lot
from app.models.product import Product
from app.services import kardex_jair_service
from app.utils.kardex_jair_parser import FilaKardex, ResultadoParser


# ── Categorías de producto → hoja del Kardex ─────────────────────────────────

TIPO_A_HOJA: dict[str | None, str] = {
    "reactivo": "REACTIVOS",
    "reactivo_auxiliar": "REACTIVOS",
    "control": "REACTIVOS",
    "calibrador": "REACTIVOS",
    "diluyente": "REACTIVOS",
    "solucion_lavado": "REACTIVOS",
    "insumo": "INSUMOS",
    None: "INSUMOS",
}

HOJAS_ORDEN = ["DISPOSITIVOS MEDICOS", "INSUMOS", "REACTIVOS", "MEDICAMENTO"]


HOJAS_VALIDAS = set(HOJAS_ORDEN)

def _hoja_de_producto(prod: Product) -> str:
    """Devuelve la hoja del Kardex para este producto.
    Si generic_name guarda la hoja original (auto-creado desde el Excel de Jair),
    la usa; de lo contrario cae al mapeo por product_type."""
    if prod.generic_name and prod.generic_name.upper() in HOJAS_VALIDAS:
        return prod.generic_name.upper()
    return TIPO_A_HOJA.get(prod.product_type, "INSUMOS")


# ── Esqueleto inicial (lotes activos del sistema) ─────────────────────────────

async def _esqueleto_desde_sistema(db: AsyncSession) -> list[dict]:
    """Genera un listado de filas a partir de todos los lotes del sistema (excepto retirados).
    Se incluyen agotados y vencidos porque Jair puede recibir nuevos ingresos en el mes."""
    rows_q = await db.execute(
        select(Lot, Product)
        .join(Product, Lot.product_id == Product.id)
        .where(Lot.status != "retirado")
        .order_by(Product.name, Lot.lot_number)
    )
    filas: list[dict] = []
    for lot, prod in rows_q.all():
        filas.append({
            "hoja": _hoja_de_producto(prod),
            "nombre": prod.name,
            "lote": lot.lot_number,
            "vencimiento": lot.expiry_date.isoformat() if lot.expiry_date else None,
            "invima": prod.invima_registry or "",
            "fabricante": "",
            "proveedor": "",
            "saldo_anterior": float(lot.current_quantity or 0),
            "total_entradas": 0.0,
            "total_salidas": 0.0,
            "dias_entradas": {},
            "dias_salidas": {},
        })
    return filas


# ── CRUD de borradores ────────────────────────────────────────────────────────

async def obtener_borrador(db: AsyncSession, period: str) -> dict:
    """Devuelve el borrador del mes o un esqueleto vacío desde los lotes activos."""
    result = await db.execute(
        select(WarehouseKardexDraft).where(WarehouseKardexDraft.period == period)
    )
    draft = result.scalar_one_or_none()
    if draft and draft.rows:
        return {
            "period": draft.period,
            "status": draft.status,
            "rows": draft.rows,
            "updated_at": draft.updated_at.isoformat(),
        }
    # Sin borrador o borrador vacío → esqueleto desde los lotes del sistema
    filas = await _esqueleto_desde_sistema(db)
    return {
        "period": period,
        "status": "borrador",
        "rows": filas,
        "updated_at": None,
    }


async def guardar_borrador(
    db: AsyncSession,
    period: str,
    rows: list[dict],
    user_id: uuid.UUID,
) -> dict:
    result = await db.execute(
        select(WarehouseKardexDraft).where(WarehouseKardexDraft.period == period)
    )
    draft = result.scalar_one_or_none()
    if draft is None:
        draft = WarehouseKardexDraft(
            period=period,
            rows=rows,
            status="borrador",
            created_by=user_id,
            updated_by=user_id,
        )
        db.add(draft)
    else:
        draft.rows = rows
        draft.status = "borrador"
        draft.updated_by = user_id
    await db.commit()
    await db.refresh(draft)
    return {
        "period": draft.period,
        "status": draft.status,
        "rows": draft.rows,
        "updated_at": draft.updated_at.isoformat(),
    }


# ── Importar desde borrador ───────────────────────────────────────────────────

def _borrador_a_parser(period: str, rows: list[dict]) -> ResultadoParser:
    """Convierte las filas del borrador al formato ResultadoParser para reutilizar el service."""
    try:
        anio, mes = int(period[:4]), int(period[5:7])
    except (ValueError, IndexError):
        anio, mes = 0, 0

    filas_parsed: list[FilaKardex] = []
    for idx, row in enumerate(rows, start=1):
        venc_str = row.get("vencimiento") or "2099-12-31"
        try:
            venc = date.fromisoformat(venc_str)
        except ValueError:
            venc = date(2099, 12, 31)

        filas_parsed.append(FilaKardex(
            numero_fila=idx,
            hoja=row.get("hoja", "INSUMOS"),
            nombre=row.get("nombre", ""),
            lote=row.get("lote", "S/L"),
            vencimiento=venc,
            invima=row.get("invima") or "",
            fabricante=row.get("fabricante") or "",
            proveedor=row.get("proveedor") or "",
            saldo_anterior=float(row.get("saldo_anterior") or 0),
            total_entradas=float(row.get("total_entradas") or 0),
            total_salidas=float(row.get("total_salidas") or 0),
            saldo_final=(
                float(row.get("saldo_anterior") or 0)
                + float(row.get("total_entradas") or 0)
                - float(row.get("total_salidas") or 0)
            ),
            entradas_por_dia={int(k): float(v) for k, v in (row.get("dias_entradas") or {}).items()},
            salidas_por_dia={int(k): float(v) for k, v in (row.get("dias_salidas") or {}).items()},
        ))

    return ResultadoParser(anio=anio, mes=mes, filas=filas_parsed, advertencias=[])


async def importar_borrador(
    db: AsyncSession,
    period: str,
    user_id: uuid.UUID,
    confirm: bool,
    replace: bool,
) -> dict:
    """Importa el borrador guardado para el período dado."""
    result = await db.execute(
        select(WarehouseKardexDraft).where(WarehouseKardexDraft.period == period)
    )
    draft = result.scalar_one_or_none()
    if draft is None:
        return {"ok": False, "error": f"No hay borrador guardado para el período {period}. Llena el Kardex y guarda antes de importar."}
    if not draft.rows:
        return {"ok": False, "error": "El borrador está vacío. Llena el Kardex primero."}

    parsed = _borrador_a_parser(period, draft.rows)
    resultado = await kardex_jair_service.procesar(
        db=db,
        parsed=parsed,
        user_id=user_id,
        confirm=confirm,
        replace=replace,
    )

    if confirm and resultado.get("ok"):
        # Marcar el borrador como importado
        draft2 = (await db.execute(
            select(WarehouseKardexDraft).where(WarehouseKardexDraft.period == period)
        )).scalar_one_or_none()
        if draft2:
            draft2.status = "importado"
            draft2.updated_by = user_id
        await db.commit()

    return resultado
