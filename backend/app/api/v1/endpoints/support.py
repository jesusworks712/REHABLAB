"""Módulo de soporte y reporte de mejoras (migración 023).

Todos los usuarios autenticados pueden crear tickets.
El admin ve y responde todos.
"""

from fastapi import APIRouter, Depends, Form, Query, UploadFile, File, status
from typing import List
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import TODOS_LOS_ROLES, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.support import TicketCreate, TicketDetail, TicketSummary, TicketUpdate, TicketRespond, MessageOut
from app.services import support_service as svc

router = APIRouter()
auth = require_roles(*TODOS_LOS_ROLES)
solo_admin = require_roles("admin")


# ---------------------------------------------------------------------------
# Lectura
# ---------------------------------------------------------------------------

@router.get("/tickets", response_model=list[TicketSummary])
async def list_tickets(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    """Lista tickets: el admin ve todos; los demás ven solo los suyos."""
    return await svc.listar(db, user)


@router.get("/tickets/count")
async def ticket_count(db: AsyncSession = Depends(get_db), user: User = Depends(auth)):
    """Insignia del menú: pendientes para el admin o respuestas nuevas para el usuario."""
    return await svc.contar_nuevos(db, user)


@router.get("/tickets/{ticket_id}", response_model=TicketDetail)
async def get_ticket(ticket_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(auth)):
    return await svc.obtener(db, ticket_id, user)


# ---------------------------------------------------------------------------
# Escritura (usuario)
# ---------------------------------------------------------------------------

@router.post("/tickets", status_code=status.HTTP_201_CREATED, response_model=TicketDetail)
async def create_ticket(
    data: TicketCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    """Crea un ticket en borrador."""
    result = await svc.crear(db, data, user)
    await db.commit()
    return result


@router.put("/tickets/{ticket_id}", response_model=TicketDetail)
async def update_ticket(
    ticket_id: int,
    data: TicketUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    """Actualiza un borrador (auto-guardado)."""
    result = await svc.actualizar(db, ticket_id, data, user)
    await db.commit()
    return result


@router.post("/tickets/{ticket_id}/submit", response_model=TicketDetail)
async def submit_ticket(
    ticket_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    """Envía el ticket al administrador."""
    result = await svc.enviar(db, ticket_id, user)
    await db.commit()
    return result


@router.post("/tickets/{ticket_id}/messages", response_model=TicketDetail)
async def send_message(
    ticket_id: int,
    content: str = Form(...),
    files: List[UploadFile] = File(default=[]),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    """Envía un mensaje en el hilo del ticket (con adjuntos opcionales)."""
    parsed_files = []
    for f in files:
        data = await f.read()
        mime = f.content_type or "application/octet-stream"
        parsed_files.append((f.filename or "archivo", mime, data))
    result = await svc.enviar_mensaje(db, ticket_id, content, parsed_files, user)
    await db.commit()
    return result


@router.delete("/tickets/{ticket_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_ticket(
    ticket_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    """Elimina un borrador (el autor o el admin)."""
    await svc.eliminar_borrador(db, ticket_id, user)
    await db.commit()


# ---------------------------------------------------------------------------
# Adjuntos
# ---------------------------------------------------------------------------

@router.post("/tickets/{ticket_id}/attachments", status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    ticket_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    """Adjunta una imagen, video o PDF a un borrador."""
    data = await file.read()
    mime = file.content_type or "application/octet-stream"
    result = await svc.subir_adjunto(db, ticket_id, file.filename or "archivo", mime, data, user)
    await db.commit()
    return result


@router.delete("/tickets/{ticket_id}/attachments/{att_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_attachment(
    ticket_id: int,
    att_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    await svc.eliminar_adjunto(db, ticket_id, att_id, user)
    await db.commit()


@router.get("/tickets/{ticket_id}/attachments/{att_id}")
async def download_attachment(
    ticket_id: int,
    att_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(auth),
):
    """Descarga o muestra el archivo adjunto."""
    data, mime, filename = await svc.descargar_adjunto(db, ticket_id, att_id, user)
    disposition = "inline" if mime.startswith("image/") or mime == "application/pdf" else "attachment"
    return Response(
        content=data,
        media_type=mime,
        headers={"Content-Disposition": f'{disposition}; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Administración
# ---------------------------------------------------------------------------

@router.post("/tickets/{ticket_id}/review", response_model=TicketDetail)
async def mark_in_review(
    ticket_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(solo_admin),
):
    """El admin marca el ticket como en revisión."""
    result = await svc.cambiar_estado(db, ticket_id, "en_revision", user)
    await db.commit()
    return result


@router.post("/tickets/{ticket_id}/respond", response_model=TicketDetail)
async def respond_ticket(
    ticket_id: int,
    data: TicketRespond,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(solo_admin),
):
    """El admin responde y marca el ticket como resuelto."""
    result = await svc.responder(db, ticket_id, data, user)
    await db.commit()
    return result


@router.post("/purge")
async def purge_attachments(
    dias: int = Query(default=90, ge=30, description="Días desde resolución para purgar"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(solo_admin),
):
    """Purga archivos físicos de tickets resueltos hace más de N días (default 90)."""
    result = await svc.purgar_adjuntos(db, dias, user)
    await db.commit()
    return result
