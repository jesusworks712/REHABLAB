"""Pedidos de compra: borrador, aprobación, recepción y orden en Excel para el proveedor."""

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ROLES_APROBAR_PEDIDOS,
    ROLES_EDITAR_PEDIDOS,
    ROLES_RECIBIR_PEDIDOS,
    ROLES_VER_PEDIDOS,
    get_current_user,
    require_roles,
)
from app.core.database import get_db
from app.models.user import User
from app.schemas.common import Page
from app.schemas.purchase import (
    GenerateResult,
    OrderDetail,
    OrderListItem,
    OrderStatus,
    OrderWrite,
    ReasonRequest,
    ReceiveRequest,
)
from app.schemas.lab import SuggestedOrderIn
from app.services import purchase_order_service as service
from app.services.audit_service import registrar_auditoria
from app.services.report_service import nombre_laboratorio
from app.utils.purchase_order_xlsx import build_purchase_order_xlsx
from app.utils.purchase_order_pdf import build_purchase_order_pdf

router = APIRouter(dependencies=[Depends(get_current_user)])
lector = require_roles(*ROLES_VER_PEDIDOS)
editor = require_roles(*ROLES_EDITAR_PEDIDOS)
aprobador = require_roles(*ROLES_APROBAR_PEDIDOS)
receptor = require_roles(*ROLES_RECIBIR_PEDIDOS)

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/", response_model=Page[OrderListItem], dependencies=[Depends(lector)])
async def list_orders(
    db: AsyncSession = Depends(get_db),
    status_: OrderStatus | None = Query(None, alias="status"),
    supplier_id: int | None = None,
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    requested_by: uuid.UUID | None = None,
    search: str | None = Query(None, max_length=30, description="Número de pedido"),
    page: int = Query(1, ge=1),
    per_page: int = Query(25, ge=1, le=200),
):
    return await service.listar_pedidos(db, status_, supplier_id, fecha_inicio, fecha_fin, requested_by, search, page, per_page)


@router.post("/generate", response_model=GenerateResult, status_code=status.HTTP_201_CREATED)
async def generate(db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    """Convierte el pedido sugerido (stock útil bajo el mínimo) en borradores, uno por proveedor."""
    return await service.generar_desde_sugerido(db, user.id)


@router.post("/generate-suggested", response_model=GenerateResult, status_code=status.HTTP_201_CREATED)
async def generate_suggested(data: SuggestedOrderIn, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    """Borradores (uno por proveedor) desde la estadística para pedido con las cantidades confirmadas
    (promedio 3 meses + 20 % + controles ÷ rendimiento)."""
    from app.services import production_service

    return await production_service.generar_pedido(db, data, user.id)


@router.post("/", response_model=OrderDetail, status_code=status.HTTP_201_CREATED)
async def create_order(data: OrderWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    """Pedido manual (queda en borrador)."""
    order = await service.crear_pedido(db, data, user.id)
    return await service.obtener_pedido(db, order.id)


@router.get("/{order_id}", response_model=OrderDetail, dependencies=[Depends(lector)])
async def get_order(order_id: int, db: AsyncSession = Depends(get_db)):
    return await service.obtener_pedido(db, order_id)


@router.put("/{order_id}", response_model=OrderDetail)
async def update_order(order_id: int, data: OrderWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    """Editar un borrador: proveedor, ítems (reemplazan a los anteriores), IVA, notas y entrega."""
    return await service.actualizar_pedido(db, order_id, data, user.id)


@router.post("/{order_id}/submit", response_model=OrderDetail)
async def submit(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await service.enviar_a_aprobacion(db, order_id, user.id)


@router.post("/{order_id}/approve", response_model=OrderDetail)
async def approve(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(aprobador)):
    return await service.aprobar(db, order_id, user.id)


@router.post("/{order_id}/mark-sent", response_model=OrderDetail)
async def mark_sent(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    """Marca un pedido aprobado como enviado al proveedor."""
    return await service.marcar_enviado(db, order_id, user.id)


@router.post("/{order_id}/reject", response_model=OrderDetail)
async def reject(order_id: int, data: ReasonRequest, db: AsyncSession = Depends(get_db), user: User = Depends(aprobador)):
    """Devuelve el pedido a borrador con el motivo."""
    return await service.rechazar(db, order_id, data.reason, user.id)


@router.post("/{order_id}/receive", response_model=OrderDetail)
async def receive(order_id: int, data: ReceiveRequest, db: AsyncSession = Depends(get_db), user: User = Depends(receptor)):
    """Registra lo recibido: crea un lote por línea con su vencimiento y la entrada de inventario."""
    return await service.recibir(db, order_id, data, user.id)


@router.post("/{order_id}/cancel", response_model=OrderDetail)
async def cancel(order_id: int, data: ReasonRequest, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await service.cancelar(db, order_id, data.reason, user.id)


PDF = "application/pdf"


@router.get("/{order_id}/download")
async def download(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    """Orden de compra en Excel para enviar al proveedor."""
    order = await service.obtener_pedido(db, order_id)
    content = build_purchase_order_xlsx(order, await nombre_laboratorio(db))
    filename = f"orden_compra_{order.order_number}.xlsx"
    await registrar_auditoria(
        db, user_id=user.id, action="export", entity_type="purchase_order", entity_id=order.id,
        new_values={"archivo": filename},
        description=f"{user.full_name} descargó la orden de compra {order.order_number} "
                    f"({order.supplier.business_name}) en Excel.",
    )
    return Response(content=content, media_type=XLSX, headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.get("/{order_id}/download-pdf")
async def download_pdf(order_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    """Orden de compra en PDF para imprimir o enviar al proveedor."""
    order = await service.obtener_pedido(db, order_id)
    content = build_purchase_order_pdf(order, await nombre_laboratorio(db))
    filename = f"orden_compra_{order.order_number}.pdf"
    await registrar_auditoria(
        db, user_id=user.id, action="export", entity_type="purchase_order", entity_id=order.id,
        new_values={"archivo": filename},
        description=f"{user.full_name} descargó la orden de compra {order.order_number} en PDF.",
    )
    return Response(content=content, media_type=PDF, headers={"Content-Disposition": f'attachment; filename="{filename}"'})
