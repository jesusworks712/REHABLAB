"""Facturas y remisiones que sube la bodega (migración 015)."""

from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_SUBIR_FACTURAS, ROLES_VER_FACTURAS, require_roles
from app.core.database import get_db
from app.models.user import User
from app.services import invoice_service as svc

router = APIRouter()
ver = require_roles(*ROLES_VER_FACTURAS)
subir = require_roles(*ROLES_SUBIR_FACTURAS)


@router.get("/")
async def list_invoices(order_id: int | None = Query(None), db: AsyncSession = Depends(get_db), _: User = Depends(ver)):
    return await svc.listar(db, order_id)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def upload_invoice(
    file: UploadFile = File(...),
    order_id: int | None = Form(None),
    invoice_number: str | None = Form(None),
    notes: str | None = Form(None),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(subir),
):
    """Sube la factura (PDF o foto, hasta 10 MB) y avisa a estadística y coordinación."""
    content = await file.read(svc.MAX_BYTES + 1)
    return await svc.subir(db, content=content, file_name=file.filename or "", content_type=file.content_type,
                           order_id=order_id, invoice_number=invoice_number, notes=notes, user_id=user.id)


@router.get("/{invoice_id}/download")
async def download_invoice(invoice_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(ver)):
    content, media, name = await svc.descargar(db, invoice_id, user.id)
    return Response(content=content, media_type=media,
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})
