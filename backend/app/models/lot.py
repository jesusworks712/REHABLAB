"""Modelo de lotes de producto."""

from datetime import datetime, date

from sqlalchemy import String, Integer, Numeric, Date, Boolean, ForeignKey, Text, Enum
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.utils.dates import ahora_utc


class Lot(Base):
    __tablename__ = "lots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    lot_number: Mapped[str] = mapped_column(String(100), nullable=False)
    supplier_id: Mapped[int | None] = mapped_column(ForeignKey("suppliers.id"))
    warehouse_id: Mapped[int | None] = mapped_column(ForeignKey("warehouses.id"))

    initial_quantity: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    current_quantity: Mapped[float] = mapped_column(Numeric(12, 4), default=0)

    unit_cost: Mapped[float] = mapped_column(Numeric(14, 4), nullable=False)
    purchase_price: Mapped[float | None] = mapped_column(Numeric(14, 2))
    invoice_number: Mapped[str | None] = mapped_column(String(50))

    manufacture_date: Mapped[date | None] = mapped_column(Date)
    expiry_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    received_date: Mapped[date] = mapped_column(Date, default=date.today)

    status: Mapped[str] = mapped_column(
        Enum("disponible", "agotado", "vencido", "cuarentena", "retirado",
             name="lot_status", create_type=False),
        default="disponible", index=True
    )

    certificate_of_analysis: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text)
    # Temperatura medida al recibir (°C), migración 015
    arrival_temperature: Mapped[float | None] = mapped_column(Numeric(5, 2))

    # Ítem del pedido de compra con el que llegó (si entró por recepción de pedido)
    purchase_order_item_id: Mapped[int | None] = mapped_column(ForeignKey("purchase_order_items.id"))

    created_by: Mapped[str | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)

    # Relaciones
    product = relationship("Product", back_populates="lots")
    supplier = relationship("Supplier")
    warehouse = relationship("Warehouse")
    movements = relationship("InventoryMovement", back_populates="lot")
