"""Proveedores: ficha, catálogo de productos, incidentes y evidencia."""

from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ROLES_EDITAR_PROVEEDORES,
    ROLES_REGISTRAR_INCIDENTES,
    ROLES_RESOLVER_INCIDENTES,
    ROLES_VER_PROVEEDORES,
    get_current_user,
    require_roles,
)
from app.core.database import get_db
from app.models.user import User
from app.schemas.common import Page
from app.schemas.supplier import (
    IncidentCreate,
    IncidentRead,
    IncidentUpdate,
    SupplierDetail,
    SupplierListItem,
    SupplierProductRead,
    SupplierProductWrite,
    SupplierWrite,
)
from app.services import supplier_service

router = APIRouter(dependencies=[Depends(get_current_user)])
lector = require_roles(*ROLES_VER_PROVEEDORES)
editor = require_roles(*ROLES_EDITAR_PROVEEDORES)


@router.get("/", response_model=Page[SupplierListItem], dependencies=[Depends(lector)])
async def list_suppliers(
    db: AsyncSession = Depends(get_db),
    search: str | None = Query(None, max_length=100, description="Empresa, contacto, código o NIT"),
    active: Literal["true", "false", ""] = Query("true", description="true: activos (defecto); false: inactivos; vacío: todos"),
    page: int = Query(1, ge=1),
    per_page: int = Query(25, ge=1, le=200),
):
    activos = None if active == "" else active == "true"
    return await supplier_service.listar_proveedores(db, search, activos, page, per_page)


@router.get("/{supplier_id}", response_model=SupplierDetail, dependencies=[Depends(lector)])
async def get_supplier(supplier_id: int, db: AsyncSession = Depends(get_db)):
    """Ficha con productos, historial de pedidos, incidentes y estadísticas."""
    return await supplier_service.obtener_proveedor(db, supplier_id)


@router.post("/", response_model=SupplierDetail, status_code=status.HTTP_201_CREATED)
async def create_supplier(data: SupplierWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await supplier_service.crear_proveedor(db, data, user.id)


@router.put("/{supplier_id}", response_model=SupplierDetail)
async def update_supplier(supplier_id: int, data: SupplierWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await supplier_service.actualizar_proveedor(db, supplier_id, data, user.id)


@router.delete("/{supplier_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_supplier(supplier_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    """Desactiva el proveedor (borrado lógico). No elimina historial de pedidos ni incidentes."""
    await supplier_service.desactivar_proveedor(db, supplier_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{supplier_id}/products", response_model=SupplierProductRead, status_code=status.HTTP_201_CREATED)
async def add_product(
    supplier_id: int, data: SupplierProductWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)
):
    """Agrega el producto al catálogo (si ya estaba, actualiza precio y tiempo de entrega)."""
    return await supplier_service.agregar_producto(db, supplier_id, data, user.id)


@router.delete("/{supplier_id}/products/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_product(supplier_id: int, product_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    await supplier_service.quitar_producto(db, supplier_id, product_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{supplier_id}/incidents", response_model=IncidentRead, status_code=status.HTTP_201_CREATED)
async def report_incident(
    supplier_id: int,
    data: IncidentCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_REGISTRAR_INCIDENTES)),
):
    return await supplier_service.registrar_incidente(db, supplier_id, data, user.id)


@router.put("/{supplier_id}/incidents/{incident_id}", response_model=IncidentRead)
async def update_incident(
    supplier_id: int,
    incident_id: int,
    data: IncidentUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_RESOLVER_INCIDENTES)),
):
    """Agregar la resolución (cierra el incidente) o corregir severidad y descripción."""
    return await supplier_service.actualizar_incidente(db, supplier_id, incident_id, data, user.id)


@router.get("/{supplier_id}/incidents", response_model=list[IncidentRead], dependencies=[Depends(lector)])
async def list_incidents(supplier_id: int, db: AsyncSession = Depends(get_db)):
    return (await supplier_service.obtener_proveedor(db, supplier_id)).incidents


@router.get("/{supplier_id}/purchase-history", dependencies=[Depends(lector)])
async def purchase_history(supplier_id: int, db: AsyncSession = Depends(get_db)):
    """Pedidos del proveedor (más recientes primero) con sus estadísticas."""
    d = await supplier_service.obtener_proveedor(db, supplier_id)
    return {"orders": d.orders, "stats": d.stats}


# --- Evidencia de incidentes (fotos/archivos, migración 019) ---

@router.post("/{supplier_id}/incidents/{incident_id}/evidence", status_code=status.HTTP_201_CREATED)
async def upload_evidence(
    supplier_id: int,
    incident_id: int,
    file: UploadFile = File(...),
    caption: str | None = Form(None),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_REGISTRAR_INCIDENTES)),
):
    """Adjunta una foto o archivo (JPG, PNG, WEBP, PDF; hasta 10 MB) como evidencia del incidente."""
    content = await file.read(10 * 1024 * 1024 + 1)
    return await supplier_service.subir_evidencia(
        db, supplier_id, incident_id, content=content, file_name=file.filename or "",
        content_type=file.content_type, caption=caption, user_id=user.id,
    )


@router.get("/{supplier_id}/incidents/{incident_id}/evidence", dependencies=[Depends(lector)])
async def list_evidence(supplier_id: int, incident_id: int, db: AsyncSession = Depends(get_db)):
    return await supplier_service.listar_evidencia(db, supplier_id, incident_id)


@router.get("/{supplier_id}/incidents/{incident_id}/evidence/{evidence_id}/download", dependencies=[Depends(lector)])
async def download_evidence(supplier_id: int, incident_id: int, evidence_id: int,
                            db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    content, media, name = await supplier_service.descargar_evidencia(db, supplier_id, incident_id, evidence_id)
    return Response(content=content, media_type=media,
                    headers={"Content-Disposition": f"inline; filename*=UTF-8''{quote(name)}"})
