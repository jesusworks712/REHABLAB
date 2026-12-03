"""Schemas compartidos."""

from pydantic import BaseModel


class Page[T](BaseModel):
    """Respuesta paginada estándar (coincide con PaginatedResponse del frontend)."""

    data: list[T]
    total: int
    page: int
    per_page: int
    pages: int

    @classmethod
    def build(cls, data: list[T], total: int, page: int, per_page: int) -> "Page[T]":
        return cls(
            data=data,
            total=total,
            page=page,
            per_page=per_page,
            pages=(total + per_page - 1) // per_page if per_page else 0,
        )
