"""Modelos para pedidos a sedes (migración 033)."""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.utils.dates import ahora_utc


class SiteLocation(Base):
    __tablename__ = "site_locations"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    address: Mapped[str | None] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)

    orders: Mapped[list["SiteOrder"]] = relationship(back_populates="location")


class SiteProduct(Base):
    __tablename__ = "site_products"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), unique=True)
    presentation: Mapped[str | None] = mapped_column(String(150))
    default_supplier: Mapped[str | None] = mapped_column(String(100))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)


class SiteOrder(Base):
    __tablename__ = "site_orders"

    id: Mapped[int] = mapped_column(primary_key=True)
    order_number: Mapped[str] = mapped_column(String(20), unique=True)
    site_location_id: Mapped[int] = mapped_column(ForeignKey("site_locations.id"))
    year: Mapped[int] = mapped_column(Integer)
    month: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="borrador")
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)
    sent_at: Mapped[datetime | None] = mapped_column()
    delivered_at: Mapped[datetime | None] = mapped_column()
    delivered_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))

    location: Mapped["SiteLocation"] = relationship(back_populates="orders")
    items: Mapped[list["SiteOrderItem"]] = relationship(back_populates="order", cascade="all, delete-orphan")
    creator: Mapped["User"] = relationship(foreign_keys=[created_by])

    @property
    def location_name(self) -> str:
        return self.location.name if self.location else ""


class SiteOrderItem(Base):
    __tablename__ = "site_order_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    site_order_id: Mapped[int] = mapped_column(ForeignKey("site_orders.id", ondelete="CASCADE"))
    site_product_id: Mapped[int] = mapped_column(ForeignKey("site_products.id"))
    quantity: Mapped[int] = mapped_column(Integer)
    quantity_delivered: Mapped[int | None] = mapped_column(Integer)
    notes: Mapped[str | None] = mapped_column(String(255))

    order: Mapped["SiteOrder"] = relationship(back_populates="items")
    product: Mapped["SiteProduct"] = relationship()


from app.models.user import User  # noqa: E402
