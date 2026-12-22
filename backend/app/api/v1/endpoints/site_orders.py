"""Pedidos a sedes: IPS Nueva Popayán, Piendamó, Timbío, VPH, Rosas (migración 033)."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.site_orders import (
    SiteLocationCreate,
    SiteLocationOut,
    SiteOrderCreate,
    SiteOrderDeliverItem,
    SiteOrderItemCreate,
    SiteProductCreate,
    SiteProductOut,
    SiteProductUpdate,
)
from app.services import site_order_service as svc
from app.services.site_order_export import generar_excel, generar_pdf
from app.services.audit_service import registrar_auditoria

router = APIRouter()

ROLES_PEDIDOS_SEDES = ("admin", "coordinador", "auxiliar")
ver = require_roles("admin", "coordinador", "auxiliar", "compras", "gerencia", "auditor")
editar = require_roles(*ROLES_PEDIDOS_SEDES)


# ── Sedes ──

@router.get("/locations", response_model=list[SiteLocationOut])
async def list_locations(db: AsyncSession = Depends(get_db), _: User = Depends(ver)):
    return await svc.listar_sedes(db)


@router.post("/locations", response_model=SiteLocationOut, status_code=status.HTTP_201_CREATED)
async def create_location(
    data: SiteLocationCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editar),
):
    sede = await svc.crear_sede(db, name=data.name, address=data.address, user_id=user.id)
    await db.commit()
    return sede


# ── Productos de sede ──

@router.get("/products", response_model=list[SiteProductOut])
async def list_products(
    q: str | None = None,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(ver),
):
    return await svc.listar_productos(db, q=q)


@router.post("/products", response_model=SiteProductOut, status_code=status.HTTP_201_CREATED)
async def create_product(
    data: SiteProductCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editar),
):
    prod = await svc.crear_producto(
        db, name=data.name, presentation=data.presentation,
        default_supplier=data.default_supplier, user_id=user.id,
    )
    await db.commit()
    return prod


@router.put("/products/{product_id}", response_model=SiteProductOut)
async def update_product(
    product_id: int,
    data: SiteProductUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editar),
):
    prod = await svc.actualizar_producto(db, product_id, user_id=user.id, **data.model_dump(exclude_unset=True))
    await db.commit()
    return prod


@router.post("/products/bulk", status_code=status.HTTP_201_CREATED)
async def bulk_create_products(
    productos: list[SiteProductCreate],
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editar),
):
    result = await svc.cargar_productos_masivo(
        db, [p.model_dump() for p in productos], user_id=user.id,
    )
    await db.commit()
    return result


# ── Pedidos ──

@router.get("/")
async def list_orders(
    site_location_id: int | None = None,
    year: int | None = None,
    month: int | None = None,
    status: Literal["borrador", "enviado", "entregado", "cancelado"] | None = None,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(ver),
):
    return await svc.listar_pedidos(
        db, site_location_id=site_location_id, year=year, month=month, status=status,
    )


@router.get("/{order_id}")
async def get_order(order_id: int, db: AsyncSession = Depends(get_db), _: User = Depends(ver)):
    order = await svc.obtener_pedido(db, order_id)
    return _serialize_order(order)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_order(
    data: SiteOrderCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editar),
):
    order = await svc.crear_pedido(
        db,
        site_location_id=data.site_location_id,
        year=data.year,
        month=data.month,
        notes=data.notes,
        items=[i.model_dump() for i in data.items],
        user_id=user.id,
    )
    await db.commit()
    return _serialize_order(order)


@router.post("/{order_id}/send")
async def send_order(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editar)):
    order = await svc.enviar_pedido(db, order_id, user_id=user.id)
    await db.commit()
    return _serialize_order(order)


@router.post("/{order_id}/deliver")
async def deliver_order(
    order_id: int,
    entregas: list[SiteOrderDeliverItem],
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editar),
):
    order = await svc.entregar_pedido(
        db, order_id, entregas=[e.model_dump() for e in entregas], user_id=user.id,
    )
    await db.commit()
    return _serialize_order(order)


@router.post("/{order_id}/cancel")
async def cancel_order(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editar)):
    order = await svc.cancelar_pedido(db, order_id, user_id=user.id)
    await db.commit()
    return _serialize_order(order)


@router.delete("/{order_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_order(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editar)):
    await svc.eliminar_pedido(db, order_id, user_id=user.id)
    await db.commit()


@router.post("/{order_id}/items")
async def add_items(
    order_id: int,
    items: list[SiteOrderItemCreate],
    db: AsyncSession = Depends(get_db),
    user: User = Depends(editar),
):
    order = await svc.agregar_items(db, order_id, items=[i.model_dump() for i in items], user_id=user.id)
    await db.commit()
    return _serialize_order(order)


@router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_item(item_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editar)):
    await svc.eliminar_item(db, item_id, user_id=user.id)
    await db.commit()


@router.get("/{order_id}/download")
async def download_order(
    order_id: int,
    format: Literal["xlsx", "pdf"] = "xlsx",
    db: AsyncSession = Depends(get_db),
    user: User = Depends(ver),
):
    order = await svc.obtener_pedido(db, order_id)
    await registrar_auditoria(
        db, user_id=user.id, action="export",
        entity_type="site_order", entity_id=order.id,
        description=f"Descargó el pedido {order.order_number} en {format.upper()}.",
    )
    await db.commit()

    if format == "pdf":
        content = generar_pdf(order)
        return Response(
            content=content,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="pedido_{order.order_number}.pdf"'},
        )
    else:
        content = generar_excel(order)
        return Response(
            content=content,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="pedido_{order.order_number}.xlsx"'},
        )


def _serialize_order(order) -> dict:
    return {
        "id": order.id,
        "order_number": order.order_number,
        "site_location_id": order.site_location_id,
        "location_name": order.location.name,
        "year": order.year,
        "month": order.month,
        "status": order.status,
        "notes": order.notes,
        "created_by": str(order.created_by),
        "created_at": order.created_at.isoformat() if order.created_at else None,
        "updated_at": order.updated_at.isoformat() if order.updated_at else None,
        "sent_at": order.sent_at.isoformat() if order.sent_at else None,
        "delivered_at": order.delivered_at.isoformat() if order.delivered_at else None,
        "items": [
            {
                "id": item.id,
                "site_product_id": item.site_product_id,
                "product_name": item.product.name,
                "presentation": item.product.presentation,
                "default_supplier": item.product.default_supplier,
                "quantity": item.quantity,
                "quantity_delivered": item.quantity_delivered,
                "notes": item.notes,
            }
            for item in order.items
        ],
    }
