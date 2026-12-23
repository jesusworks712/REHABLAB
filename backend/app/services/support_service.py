"""Lógica de negocio del módulo de soporte y mejoras (migración 023)."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import select, func, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.support import SupportTicket, SupportAttachment, SupportMessage
from app.models.user import User
from app.schemas.support import (
    AttachmentOut, MessageOut, TicketCreate, TicketDetail, TicketSummary, TicketUpdate, TicketRespond,
)
from app.services.exceptions import ServiceError
from app.utils.dates import ahora_utc
from app.utils import file_storage as fs


# ---------------------------------------------------------------------------
# Helpers internos
# ---------------------------------------------------------------------------

async def _next_number(db: AsyncSession) -> str:
    result = await db.execute(select(func.nextval("support_ticket_seq")))
    n = result.scalar_one()
    return f"SUP-{n:04d}"


async def _get_ticket(db: AsyncSession, ticket_id: int) -> SupportTicket:
    result = await db.execute(
        select(SupportTicket)
        .where(SupportTicket.id == ticket_id)
        .options(
            selectinload(SupportTicket.attachments),
            selectinload(SupportTicket.messages).selectinload(SupportMessage.attachments),
        )
    )
    t = result.scalar_one_or_none()
    if not t:
        raise ServiceError(404, "Ticket no encontrado")
    return t


async def _user_name(db: AsyncSession, user_id: uuid.UUID | None) -> str | None:
    if not user_id:
        return None
    u = await db.get(User, user_id)
    return u.full_name if u else str(user_id)


async def _user_role(db: AsyncSession, user_id: uuid.UUID | None) -> str | None:
    if not user_id:
        return None
    u = await db.get(User, user_id)
    return u.role if u else None


def _to_summary(t: SupportTicket, creator_name: str, creator_role: str, responder_name: str | None = None) -> TicketSummary:
    has_admin_msg = bool(t.admin_response) or any(getattr(m, "is_admin", False) for m in getattr(t, "messages", []))
    return TicketSummary(
        id=t.id,
        ticket_number=t.ticket_number,
        title=t.title,
        ticket_type=t.ticket_type,
        priority=t.priority,
        status=t.status,
        created_by_name=creator_name,
        created_by_role=creator_role,
        submitted_at=t.submitted_at,
        resolved_at=t.resolved_at,
        has_response=has_admin_msg,
        attachment_count=len(t.attachments),
        created_at=t.created_at,
        updated_at=t.updated_at,
    )


def _to_detail(
    t: SupportTicket,
    creator_name: str,
    creator_role: str,
    responder_name: str | None,
    sender_names: dict | None = None,
) -> TicketDetail:
    sender_names = sender_names or {}
    return TicketDetail(
        id=t.id,
        ticket_number=t.ticket_number,
        title=t.title,
        description=t.description,
        ticket_type=t.ticket_type,
        priority=t.priority,
        status=t.status,
        created_by_name=creator_name,
        created_by_role=creator_role,
        submitted_at=t.submitted_at,
        resolved_at=t.resolved_at,
        archived_at=t.archived_at,
        has_response=bool(t.admin_response) or any(m.is_admin for m in t.messages),
        attachment_count=len(t.attachments),
        created_at=t.created_at,
        updated_at=t.updated_at,
        admin_response=t.admin_response,
        responded_by_name=responder_name,
        responded_at=t.responded_at,
        attachments=[
            AttachmentOut(
                id=a.id,
                original_name=a.original_name,
                mime_type=a.mime_type,
                file_size=a.file_size,
                message_id=a.message_id,
                purged_at=a.purged_at,
                created_at=a.created_at,
            )
            for a in t.attachments
        ],
        messages=[
            MessageOut(
                id=m.id,
                sender_id=m.sender_id,
                sender_name=sender_names.get(str(m.sender_id), "Usuario"),
                is_admin=m.is_admin,
                content=m.content,
                created_at=m.created_at,
                attachments=[
                    AttachmentOut(
                        id=a.id,
                        original_name=a.original_name,
                        mime_type=a.mime_type,
                        file_size=a.file_size,
                        message_id=a.message_id,
                        purged_at=a.purged_at,
                        created_at=a.created_at,
                    )
                    for a in m.attachments
                ],
            )
            for m in t.messages
        ],
    )


# ---------------------------------------------------------------------------
# API de lectura
# ---------------------------------------------------------------------------

async def listar(db: AsyncSession, user: User) -> list[TicketSummary]:
    """El admin ve todos; los demás, solo los suyos."""
    stmt = (
        select(SupportTicket)
        .options(
            selectinload(SupportTicket.attachments),
            selectinload(SupportTicket.messages),
        )
        .order_by(SupportTicket.created_at.desc())
    )
    if user.role != "admin":
        stmt = stmt.where(SupportTicket.created_by == user.id)
    rows = (await db.execute(stmt)).scalars().all()

    creator_ids = {t.created_by for t in rows}
    creators: dict[uuid.UUID, User] = {}
    if creator_ids:
        users = (await db.execute(select(User).where(User.id.in_(creator_ids)))).scalars().all()
        creators = {u.id: u for u in users}

    result = []
    for t in rows:
        creator = creators.get(t.created_by)
        name = creator.full_name if creator else "Desconocido"
        role = creator.role if creator else ""
        result.append(_to_summary(t, name, role))
    return result


async def obtener(db: AsyncSession, ticket_id: int, user: User) -> TicketDetail:
    t = await _get_ticket(db, ticket_id)
    if user.role != "admin" and t.created_by != user.id:
        raise ServiceError(403, "No tiene acceso a este ticket")
    creator_name = await _user_name(db, t.created_by) or "Desconocido"
    creator_role = await _user_role(db, t.created_by) or ""
    responder_name = await _user_name(db, t.responded_by)
    # Cargar nombres de los remitentes de mensajes
    sender_ids = {str(m.sender_id) for m in t.messages}
    sender_names: dict[str, str] = {}
    for sid in sender_ids:
        import uuid as _uuid
        u = await db.get(User, _uuid.UUID(sid))
        if u:
            sender_names[sid] = u.full_name
    return _to_detail(t, creator_name, creator_role, responder_name, sender_names)


async def contar_nuevos(db: AsyncSession, user: User) -> dict:
    """Cuántos tickets requieren atención: para el admin = enviados/en_revision; para el usuario = con respuesta nueva."""
    if user.role == "admin":
        stmt = select(func.count()).select_from(SupportTicket).where(
            SupportTicket.status.in_(["enviado", "en_revision"])
        )
    else:
        # Resueltos con respuesta directa
        stmt_resueltos = select(func.count()).select_from(SupportTicket).where(
            SupportTicket.created_by == user.id,
            SupportTicket.status == "resuelto",

        )
        # En revisión con mensajes del admin (comentarios sin resolver)
        from app.models.support import SupportMessage as SM
        stmt_mensajes = (
            select(func.count(SupportTicket.id.distinct()))
            .select_from(SupportTicket)
            .join(SM, SM.ticket_id == SupportTicket.id)
            .where(
                SupportTicket.created_by == user.id,
                SupportTicket.status == "en_revision",
                SM.is_admin.is_(True),
            )
        )
        c1 = (await db.execute(stmt_resueltos)).scalar_one()
        c2 = (await db.execute(stmt_mensajes)).scalar_one()
        return {"count": c1 + c2}
    count = (await db.execute(stmt)).scalar_one()
    return {"count": count}  # admin path


# ---------------------------------------------------------------------------
# Escritura (usuario)
# ---------------------------------------------------------------------------

async def crear(db: AsyncSession, data: TicketCreate, user: User) -> TicketDetail:
    numero = await _next_number(db)
    t = SupportTicket(
        ticket_number=numero,
        title=data.title,
        description=data.description,
        ticket_type=data.ticket_type,
        priority=data.priority,
        status="borrador",
        created_by=user.id,
    )
    db.add(t)
    await db.flush()
    await db.refresh(t, ["attachments"])
    creator_name = user.full_name
    creator_role = user.role
    return _to_detail(t, creator_name, creator_role, None)


async def actualizar(db: AsyncSession, ticket_id: int, data: TicketUpdate, user: User) -> TicketDetail:
    t = await _get_ticket(db, ticket_id)
    if t.created_by != user.id:
        raise ServiceError(403, "Solo el autor puede editar el ticket")
    if t.status != "borrador":
        raise ServiceError(400, "Solo se pueden editar tickets en borrador")
    if data.title is not None:
        t.title = data.title
    if data.description is not None:
        t.description = data.description
    if data.ticket_type is not None:
        t.ticket_type = data.ticket_type
    if data.priority is not None:
        t.priority = data.priority
    t.updated_at = ahora_utc()
    await db.flush()
    await db.refresh(t, ["attachments"])
    creator_name = user.full_name
    creator_role = user.role
    responder_name = await _user_name(db, t.responded_by)
    return _to_detail(t, creator_name, creator_role, responder_name)


async def enviar(db: AsyncSession, ticket_id: int, user: User) -> TicketDetail:
    t = await _get_ticket(db, ticket_id)
    if t.created_by != user.id:
        raise ServiceError(403, "Solo el autor puede enviar el ticket")
    if t.status != "borrador":
        raise ServiceError(400, "El ticket ya fue enviado")
    if not t.title or not t.title.strip():
        raise ServiceError(400, "El ticket debe tener un título")
    t.status = "enviado"
    t.submitted_at = ahora_utc()
    t.updated_at = ahora_utc()
    await db.flush()
    await db.refresh(t, ["attachments"])
    creator_name = user.full_name
    creator_role = user.role
    return _to_detail(t, creator_name, creator_role, None)


async def eliminar_borrador(db: AsyncSession, ticket_id: int, user: User) -> None:
    t = await _get_ticket(db, ticket_id)
    if t.created_by != user.id and user.role != "admin":
        raise ServiceError(403, "Sin permiso para eliminar este ticket")
    if t.status != "borrador":
        raise ServiceError(400, "Solo se pueden eliminar borradores")
    # Borrar archivos físicos
    for a in t.attachments:
        fs.delete(t.id, a.stored_name)
    fs.delete_ticket_folder(t.id)
    await db.delete(t)
    await db.flush()


# ---------------------------------------------------------------------------
# Escritura (admin)
# ---------------------------------------------------------------------------

async def cambiar_estado(db: AsyncSession, ticket_id: int, nuevo_estado: str, user: User) -> TicketDetail:
    """Admin cambia estado a en_revision."""
    if user.role != "admin":
        raise ServiceError(403, "Solo el administrador puede cambiar el estado")
    t = await _get_ticket(db, ticket_id)
    if nuevo_estado == "en_revision" and t.status != "enviado":
        raise ServiceError(400, "Solo se puede poner en revisión un ticket enviado")
    t.status = nuevo_estado
    t.updated_at = ahora_utc()
    await db.flush()
    creator_name = await _user_name(db, t.created_by) or "Desconocido"
    creator_role = await _user_role(db, t.created_by) or ""
    responder_name = await _user_name(db, t.responded_by)
    return _to_detail(t, creator_name, creator_role, responder_name)


async def responder(db: AsyncSession, ticket_id: int, data: TicketRespond, user: User) -> TicketDetail:
    """Admin responde y resuelve el ticket."""
    if user.role != "admin":
        raise ServiceError(403, "Solo el administrador puede responder tickets")
    t = await _get_ticket(db, ticket_id)
    if t.status not in ("enviado", "en_revision"):
        raise ServiceError(400, "Solo se pueden responder tickets enviados o en revisión")
    t.admin_response = data.admin_response
    t.responded_by = user.id
    t.responded_at = ahora_utc()
    t.status = "resuelto"
    t.resolved_at = ahora_utc()
    t.updated_at = ahora_utc()
    await db.flush()
    creator_name = await _user_name(db, t.created_by) or "Desconocido"
    creator_role = await _user_role(db, t.created_by) or ""
    return _to_detail(t, creator_name, creator_role, user.full_name)


async def purgar_adjuntos(db: AsyncSession, dias: int, user: User) -> dict:
    """Admin: borra archivos físicos de tickets resueltos hace más de `dias` días."""
    if user.role != "admin":
        raise ServiceError(403, "Solo el administrador puede purgar adjuntos")
    from datetime import timedelta
    limite = ahora_utc() - timedelta(days=dias)
    stmt = (
        select(SupportTicket)
        .options(selectinload(SupportTicket.attachments))
        .where(SupportTicket.status == "resuelto", SupportTicket.resolved_at <= limite)
    )
    tickets = (await db.execute(stmt)).scalars().all()
    archivos_borrados = 0
    tickets_archivados = 0
    for t in tickets:
        for a in t.attachments:
            if a.purged_at is None:
                deleted = fs.delete(t.id, a.stored_name)
                if deleted:
                    archivos_borrados += 1
                a.purged_at = ahora_utc()
        fs.delete_ticket_folder(t.id)
        t.status = "archivado"
        t.archived_at = ahora_utc()
        tickets_archivados += 1
    await db.flush()
    return {"tickets_archivados": tickets_archivados, "archivos_borrados": archivos_borrados}


# ---------------------------------------------------------------------------
# Mensajes
# ---------------------------------------------------------------------------

async def enviar_mensaje(
    db: AsyncSession,
    ticket_id: int,
    content: str,
    files: list[tuple[str, str, bytes]],  # [(original_name, mime, data), ...]
    user: User,
) -> TicketDetail:
    t = await _get_ticket(db, ticket_id)
    if user.role != "admin" and t.created_by != user.id:
        raise ServiceError(403, "Sin acceso a este ticket")
    if t.status == "archivado":
        raise ServiceError(400, "El ticket está archivado")
    if t.status == "borrador":
        raise ServiceError(400, "El ticket aún no fue enviado")

    # Admin que comenta cambia estado a en_revision
    if user.role == "admin" and t.status == "enviado":
        t.status = "en_revision"
    # Usuario que responde a un ticket en_revision lo vuelve a enviado
    elif user.role != "admin" and t.status == "en_revision":
        t.status = "enviado"

    msg = SupportMessage(
        ticket_id=t.id,
        sender_id=user.id,
        content=content.strip(),
        is_admin=(user.role == "admin"),
    )
    db.add(msg)
    await db.flush()

    # Adjuntos opcionales del mensaje
    for orig_name, mime, data in files:
        err = fs.validate(mime, len(data))
        if err:
            raise ServiceError(400, err)
        stored = fs.save(t.id, orig_name, mime, data)
        att = SupportAttachment(
            ticket_id=t.id,
            message_id=msg.id,
            original_name=orig_name,
            stored_name=stored,
            mime_type=mime,
            file_size=len(data),
        )
        db.add(att)

    t.updated_at = ahora_utc()
    await db.flush()

    # Recargar con relaciones
    result = await db.execute(
        select(SupportTicket)
        .where(SupportTicket.id == ticket_id)
        .options(
            selectinload(SupportTicket.attachments),
            selectinload(SupportTicket.messages).selectinload(SupportMessage.attachments),
        )
    )
    t = result.scalar_one()

    creator_name = await _user_name(db, t.created_by) or "Desconocido"
    creator_role = await _user_role(db, t.created_by) or ""
    responder_name = await _user_name(db, t.responded_by)
    sender_ids = {str(m.sender_id) for m in t.messages}
    sender_names: dict[str, str] = {}
    for sid in sender_ids:
        import uuid as _uuid
        u = await db.get(User, _uuid.UUID(sid))
        if u:
            sender_names[sid] = u.full_name
    return _to_detail(t, creator_name, creator_role, responder_name, sender_names)


# ---------------------------------------------------------------------------
# Adjuntos
# ---------------------------------------------------------------------------

async def subir_adjunto(
    db: AsyncSession,
    ticket_id: int,
    original_name: str,
    mime: str,
    data: bytes,
    user: User,
) -> AttachmentOut:
    t = await _get_ticket(db, ticket_id)
    if t.created_by != user.id and user.role != "admin":
        raise ServiceError(403, "Sin permiso para adjuntar archivos a este ticket")
    if t.status != "borrador":
        raise ServiceError(400, "Solo se pueden adjuntar archivos a borradores")

    err = fs.validate(mime, len(data))
    if err:
        raise ServiceError(400, err)

    # Límite: máx 5 adjuntos por ticket
    if len(t.attachments) >= 5:
        raise ServiceError(400, "Máximo 5 archivos por ticket")

    stored_name = fs.save(t.id, original_name, mime, data)
    a = SupportAttachment(
        ticket_id=t.id,
        original_name=original_name,
        stored_name=stored_name,
        mime_type=mime,
        file_size=len(data),
    )
    db.add(a)
    await db.flush()
    await db.refresh(a)
    return AttachmentOut(
        id=a.id,
        original_name=a.original_name,
        mime_type=a.mime_type,
        file_size=a.file_size,
        purged_at=a.purged_at,
        created_at=a.created_at,
    )


async def eliminar_adjunto(db: AsyncSession, ticket_id: int, att_id: int, user: User) -> None:
    t = await _get_ticket(db, ticket_id)
    if t.created_by != user.id and user.role != "admin":
        raise ServiceError(403, "Sin permiso")
    if t.status != "borrador":
        raise ServiceError(400, "Solo se pueden eliminar adjuntos de borradores")
    a = await db.get(SupportAttachment, att_id)
    if not a or a.ticket_id != ticket_id:
        raise ServiceError(404, "Adjunto no encontrado")
    fs.delete(t.id, a.stored_name)
    await db.delete(a)
    await db.flush()


async def descargar_adjunto(db: AsyncSession, ticket_id: int, att_id: int, user: User) -> tuple[bytes, str, str]:
    """Devuelve (bytes, mime_type, filename)."""
    t = await db.get(SupportTicket, ticket_id)
    if not t:
        raise ServiceError(404, "Ticket no encontrado")
    if user.role != "admin" and t.created_by != user.id:
        raise ServiceError(403, "Sin acceso")
    a = await db.get(SupportAttachment, att_id)
    if not a or a.ticket_id != ticket_id:
        raise ServiceError(404, "Adjunto no encontrado")
    if a.purged_at is not None:
        raise ServiceError(410, "El archivo fue purgado")
    data = fs.read(t.id, a.stored_name)
    if data is None:
        raise ServiceError(404, "Archivo no encontrado en disco")
    return data, a.mime_type, a.original_name
