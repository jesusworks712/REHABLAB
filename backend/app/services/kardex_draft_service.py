"""Gestiona los borradores del Kardex digital de bodega (migración 017).

Un borrador almacena las filas que Jair ha llenado en la app para un mes dado.
Cuando confirma, se llama a kardex_jair_service.procesar() con los datos del borrador.
"""

from __future__ import annotations

import io
import uuid
from datetime import date

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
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
            "synced_count_at": draft.synced_count_at.isoformat() if draft.synced_count_at else None,
            "synced_count_name": draft.synced_count_name,
        }
    # Sin borrador o borrador vacío → esqueleto desde los lotes del sistema
    filas = await _esqueleto_desde_sistema(db)
    return {
        "period": period,
        "status": "borrador",
        "rows": filas,
        "updated_at": None,
        "synced_count_at": None,
        "synced_count_name": None,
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


async def sincronizar_desde_conteo(
    db: AsyncSession,
    period: str,
    items: list[dict],
    user_id: uuid.UUID,
    count_name: str | None = None,
) -> None:
    """Actualiza el borrador del Kardex de bodega con las cantidades y categorías del conteo.

    - Actualiza saldo_anterior con counted_quantity para cada lote encontrado.
    - Actualiza hoja (sección) según la categoría asignada en el conteo (product_generic_name).
    - Si no hay borrador, construye el esqueleto y aplica los saldos.
    - Respeta total_entradas y total_salidas que Jair haya llenado manualmente.
    """
    from app.utils.dates import ahora_utc as _ahora
    result = await db.execute(
        select(WarehouseKardexDraft).where(WarehouseKardexDraft.period == period)
    )
    draft = result.scalar_one_or_none()
    rows: list[dict] = draft.rows if draft and draft.rows else await _esqueleto_desde_sistema(db)

    # índice por lot_number para actualización rápida
    por_lote: dict[str, int] = {}
    for idx, row in enumerate(rows):
        lote = (row.get("lote") or "").strip()
        if lote:
            por_lote[lote] = idx

    for item in items:
        if item.get("counted_quantity") is None:
            continue
        lot_number = (item.get("lot_number") or "").strip()
        if not lot_number:
            continue

        # Categoría (hoja) elegida por Jair en el conteo
        generic_name = (item.get("product_generic_name") or "").upper().strip()
        hoja_conteo = generic_name if generic_name in HOJAS_VALIDAS else None

        if lot_number in por_lote:
            idx = por_lote[lot_number]
            rows[idx]["saldo_anterior"] = float(item["counted_quantity"])
            if hoja_conteo:
                rows[idx]["hoja"] = hoja_conteo
        else:
            # Lote que no estaba en el borrador previo — se agrega al final de la hoja correcta
            hoja = hoja_conteo or "INSUMOS"
            rows.append({
                "hoja": hoja,
                "nombre": item.get("product_name", ""),
                "lote": lot_number,
                "vencimiento": item.get("expiry_date").isoformat() if item.get("expiry_date") else None,
                "invima": "",
                "fabricante": "",
                "proveedor": "",
                "saldo_anterior": float(item["counted_quantity"]),
                "total_entradas": 0.0,
                "total_salidas": 0.0,
                "dias_entradas": {},
                "dias_salidas": {},
            })

    now = _ahora()
    if draft is None:
        draft = WarehouseKardexDraft(
            period=period, rows=rows, status="borrador",
            created_by=user_id, updated_by=user_id,
            synced_count_at=now, synced_count_name=count_name,
        )
        db.add(draft)
    else:
        draft.rows = rows
        draft.updated_by = user_id
        draft.synced_count_at = now
        draft.synced_count_name = count_name
    # No commit aquí: el caller lo maneja en su propia transacción


# ── Exportar a Excel ─────────────────────────────────────────────────────────

MESES_ES = [
    "", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]


async def exportar_excel(db: AsyncSession, period: str) -> tuple[bytes, str]:
    """Genera un Excel con las 4 hojas del Kardex de bodega para el período."""
    result = await db.execute(
        select(WarehouseKardexDraft).where(WarehouseKardexDraft.period == period)
    )
    draft = result.scalar_one_or_none()
    rows = draft.rows if draft and draft.rows else await _esqueleto_desde_sistema(db)

    try:
        anio, mes = int(period[:4]), int(period[5:7])
    except (ValueError, IndexError):
        anio, mes = 0, 0

    wb = Workbook()
    wb.remove(wb.active)

    header_font = Font(name="Arial", bold=True, size=10, color="FFFFFF")
    header_fill = PatternFill(start_color="1E3A5F", end_color="1E3A5F", fill_type="solid")
    cell_font = Font(name="Arial", size=9)
    num_font = Font(name="Arial", size=9)
    thin = Side(style="thin", color="D0D0D0")
    cell_border = Border(left=thin, right=thin, top=thin, bottom=thin)

    for hoja_name in HOJAS_ORDEN:
        hoja_rows = [r for r in rows if r.get("hoja") == hoja_name]
        ws = wb.create_sheet(title=hoja_name)

        # Título
        ws.merge_cells("A1:G1")
        ws["A1"] = f"KARDEX DE BODEGA — {hoja_name} — {MESES_ES[mes]} {anio}"
        ws["A1"].font = Font(name="Arial", bold=True, size=12, color="1E3A5F")

        headers = ["Nombre del insumo", "Lote", "Vencimiento", "Saldo anterior", "Entradas", "Salidas", "Saldo final"]
        for col, h in enumerate(headers, 1):
            c = ws.cell(row=3, column=col, value=h)
            c.font = header_font
            c.fill = header_fill
            c.alignment = Alignment(horizontal="center")
            c.border = cell_border

        for i, r in enumerate(hoja_rows, start=4):
            saldo_ant = float(r.get("saldo_anterior") or 0)
            entradas = float(r.get("total_entradas") or 0)
            salidas = float(r.get("total_salidas") or 0)
            saldo_final = saldo_ant + entradas - salidas

            vals = [
                r.get("nombre", ""),
                r.get("lote", ""),
                (r.get("vencimiento") or "")[:7],
                saldo_ant,
                entradas,
                salidas,
                saldo_final,
            ]
            for col, v in enumerate(vals, 1):
                c = ws.cell(row=i, column=col, value=v)
                c.font = num_font if col >= 4 else cell_font
                c.border = cell_border
                if col >= 4:
                    c.number_format = "#,##0"
                    c.alignment = Alignment(horizontal="right")

        # Totales
        last_row = 4 + len(hoja_rows)
        ws.cell(row=last_row, column=1, value=f"Total ({len(hoja_rows)} filas)").font = Font(name="Arial", bold=True, size=9)
        for col in (4, 5, 6, 7):
            c = ws.cell(row=last_row, column=col)
            c.value = sum(float(r.get(["", "", "", "saldo_anterior", "total_entradas", "total_salidas", ""][col - 1]) or 0) for r in hoja_rows) if col < 7 else None
            if col == 7:
                c.value = sum(
                    float(r.get("saldo_anterior") or 0) + float(r.get("total_entradas") or 0) - float(r.get("total_salidas") or 0)
                    for r in hoja_rows
                )
            elif col == 4:
                c.value = sum(float(r.get("saldo_anterior") or 0) for r in hoja_rows)
            elif col == 5:
                c.value = sum(float(r.get("total_entradas") or 0) for r in hoja_rows)
            elif col == 6:
                c.value = sum(float(r.get("total_salidas") or 0) for r in hoja_rows)
            c.font = Font(name="Arial", bold=True, size=9)
            c.number_format = "#,##0"
            c.alignment = Alignment(horizontal="right")
            c.border = cell_border

        ws.column_dimensions["A"].width = 35
        ws.column_dimensions["B"].width = 15
        ws.column_dimensions["C"].width = 12
        for col_letter in ("D", "E", "F", "G"):
            ws.column_dimensions[col_letter].width = 14

    buf = io.BytesIO()
    wb.save(buf)
    nombre = f"Kardex_Bodega_{MESES_ES[mes]}_{anio}.xlsx"
    return buf.getvalue(), nombre
