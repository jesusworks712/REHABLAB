"""Facturas y remisiones que sube la bodega (migración 015).

Jair (dic. 2026): «la factura se entrega al área de contabilidad con copia a los bacteriólogos y a
Elizabeth Clavijo». En RehabLab él sube el PDF o la foto (opcionalmente ligada al pedido) con una
nota, y estadística y coordinación reciben un aviso para descargarla. El archivo va dentro de la
base (bytea) para que lo cubran los backups de scripts/backup_db; no se borra.
"""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.lab import PurchaseInvoice
from app.models.purchase import PurchaseOrder
from app.models.supplier import Supplier
from app.models.user import User
from app.services import notice_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, NotFoundError

TIPOS = {
    "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
}
MAX_BYTES = 10 * 1024 * 1024


def _fila(f: PurchaseInvoice, nombres: dict, pedidos: dict) -> dict:
    p = pedidos.get(f.purchase_order_id)
    return {
        "id": f.id, "purchase_order_id": f.purchase_order_id, "order_number": p[0] if p else None,
        "supplier": p[1] if p else None, "invoice_number": f.invoice_number, "file_name": f.file_name,
        "content_type": f.content_type, "size_bytes": f.size_bytes, "notes": f.notes,
        "uploaded_by": nombres.get(f.uploaded_by), "uploaded_at": f.uploaded_at,
    }


async def listar(db: AsyncSession, order_id: int | None = None) -> list[dict]:
    q = select(PurchaseInvoice).order_by(PurchaseInvoice.uploaded_at.desc()).limit(500)
    if order_id:
        q = q.where(PurchaseInvoice.purchase_order_id == order_id)
    filas = list((await db.scalars(q)).all())
    uids = {f.uploaded_by for f in filas}
    nombres = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(uids)))).all()) if uids else {}
    oids = {f.purchase_order_id for f in filas if f.purchase_order_id}
    pedidos = {}
    if oids:
        pedidos = {r.id: (r.order_number, r.business_name) for r in (await db.execute(
            select(PurchaseOrder.id, PurchaseOrder.order_number, Supplier.business_name)
            .join(Supplier, Supplier.id == PurchaseOrder.supplier_id).where(PurchaseOrder.id.in_(oids))
        )).all()}
    return [_fila(f, nombres, pedidos) for f in filas]


async def subir(db: AsyncSession, *, content: bytes, file_name: str, content_type: str | None,
                order_id: int | None, invoice_number: str | None, notes: str | None, user_id: uuid.UUID) -> dict:
    tipo = (content_type or "").split(";")[0].strip().lower()
    if tipo not in TIPOS:
        raise BusinessRuleError("Suba la factura en PDF o como foto (JPG, PNG o WEBP)")
    if not content:
        raise BusinessRuleError("El archivo está vacío")
    if len(content) > MAX_BYTES:
        raise BusinessRuleError("El archivo pesa más de 10 MB: tome la foto con menos resolución o suba el PDF")
    pedido = None
    if order_id:
        pedido = await db.get(PurchaseOrder, order_id)
        if pedido is None:
            raise NotFoundError("Pedido no encontrado")
    nombre = (file_name or f"factura{TIPOS[tipo]}").replace("\\", "/").split("/")[-1][:255]
    f = PurchaseInvoice(
        purchase_order_id=order_id, invoice_number=(invoice_number or "").strip()[:50] or None, file_name=nombre,
        content_type=tipo, size_bytes=len(content), content=content, notes=(notes or "").strip() or None,
        uploaded_by=user_id,
    )
    db.add(f)
    await db.flush()
    numero = pedido.order_number if pedido else None
    await notice_service.crear_factura(db, f, numero, user_id)
    if pedido and pedido.status in ("parcialmente_recibido", "recibido"):
        await notice_service.notificar_bacteriologos_factura(db, f, pedido, user_id)
    quien = await nombre_usuario(db, user_id)
    await registrar_auditoria(
        db, user_id=user_id, action="upload",
        entity_type="purchase_order" if pedido else "purchase_invoice", entity_id=order_id or f.id,
        new_values={"factura": f.invoice_number, "archivo": nombre, "bytes": len(content), "nota": f.notes},
        description=f"{quien} subió la factura {f.invoice_number or nombre}" + (f" del pedido {numero}" if numero else ""),
    )
    pedidos = {pedido.id: (pedido.order_number, None)} if pedido else {}
    return _fila(f, {user_id: quien}, pedidos)


async def descargar(db: AsyncSession, invoice_id: int, user_id: uuid.UUID) -> tuple[bytes, str, str]:
    f = await db.get(PurchaseInvoice, invoice_id)
    if f is None:
        raise NotFoundError("Factura no encontrada")
    await registrar_auditoria(
        db, user_id=user_id, action="export", entity_type="purchase_invoice", entity_id=f.id,
        new_values={"archivo": f.file_name},
        description=f"{await nombre_usuario(db, user_id)} descargó la factura {f.invoice_number or f.file_name}",
    )
    # content es diferido (no se carga al listar): se lee aparte
    content = await db.scalar(select(PurchaseInvoice.content).where(PurchaseInvoice.id == f.id))
    return content, f.content_type, f.file_name
