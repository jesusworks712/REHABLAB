"""Almacenamiento local de archivos de soporte en disco.

Los archivos se guardan en:  <backend_dir>/uploads/support/<ticket_id>/<stored_name>

stored_name = <uuid4>.<extension_original>
"""

import uuid
import os
from pathlib import Path

# Raíz de la carpeta de uploads, relativa al backend
_BASE = Path(__file__).resolve().parent.parent.parent / "uploads" / "support"

ALLOWED_MIME: set[str] = {
    "image/jpeg", "image/png", "image/webp", "image/gif",
    "video/mp4", "video/quicktime", "video/webm", "video/mpeg",
    "application/pdf",
    # Excel
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    # Word
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
MAX_IMAGE_BYTES = 10 * 1024 * 1024   # 10 MB
MAX_VIDEO_BYTES = 50 * 1024 * 1024   # 50 MB
MAX_PDF_BYTES   = 20 * 1024 * 1024   # 20 MB
MAX_DOC_BYTES   = 20 * 1024 * 1024   # 20 MB


def _ticket_dir(ticket_id: int) -> Path:
    d = _BASE / str(ticket_id)
    d.mkdir(parents=True, exist_ok=True)
    return d


def _extension(original_name: str, mime: str) -> str:
    ext = Path(original_name).suffix.lower()
    if ext:
        return ext
    _fallback = {
        "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
        "image/gif": ".gif", "video/mp4": ".mp4", "video/quicktime": ".mov",
        "video/webm": ".webm", "video/mpeg": ".mpeg", "application/pdf": ".pdf",
        "application/msword": ".doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
        "application/vnd.ms-excel": ".xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    }
    return _fallback.get(mime, ".bin")


def validate(mime: str, size: int) -> str | None:
    """Devuelve un mensaje de error o None si el archivo es válido."""
    if mime not in ALLOWED_MIME:
        return f"Tipo de archivo no permitido: {mime}"
    if mime.startswith("video/") and size > MAX_VIDEO_BYTES:
        return f"El video supera el límite de 50 MB"
    if mime == "application/pdf" and size > MAX_PDF_BYTES:
        return f"El PDF supera el límite de 20 MB"
    if mime.startswith("image/") and size > MAX_IMAGE_BYTES:
        return f"La imagen supera el límite de 10 MB"
    if mime in (
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ) and size > MAX_DOC_BYTES:
        return f"El documento supera el límite de 20 MB"
    return None


def save(ticket_id: int, original_name: str, mime: str, data: bytes) -> str:
    """Guarda los bytes en disco y devuelve el stored_name (UUID + extensión)."""
    ext = _extension(original_name, mime)
    stored_name = f"{uuid.uuid4()}{ext}"
    path = _ticket_dir(ticket_id) / stored_name
    path.write_bytes(data)
    return stored_name


def read(ticket_id: int, stored_name: str) -> bytes | None:
    """Lee el archivo del disco; devuelve None si no existe."""
    path = _ticket_dir(ticket_id) / stored_name
    if not path.exists():
        return None
    return path.read_bytes()


def delete(ticket_id: int, stored_name: str) -> bool:
    """Borra el archivo físico. Devuelve True si existía."""
    path = _ticket_dir(ticket_id) / stored_name
    if path.exists():
        path.unlink()
        return True
    return False


def delete_ticket_folder(ticket_id: int) -> None:
    """Borra toda la carpeta del ticket (purga)."""
    import shutil
    folder = _BASE / str(ticket_id)
    if folder.exists():
        shutil.rmtree(folder, ignore_errors=True)
