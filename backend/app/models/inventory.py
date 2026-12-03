"""Modelo de movimientos de inventario."""

from datetime import datetime

from sqlalchemy import String, Integer, BigInteger, Numeric, ForeignKey, Text, Enum
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.utils.dates import ahora_utc


class InventoryMovement(Base):
    __tablename__ = "inventory_movements"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    lot_id: Mapped[int] = mapped_column(ForeignKey("lots.id"), nullable=False, index=True)
    movement_type: Mapped[str] = mapped_column(
        Enum("entrada", "salida", "ajuste_entrada", "ajuste_salida", "devolucion", "traslado_salida", "traslado_entrada",
             name="movement_type", create_type=False),
        nullable=False
    )
    quantity: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    unit_cost_at_movement: Mapped[float | None] = mapped_column(Numeric(14, 4))

    reason: Mapped[str | None] = mapped_column(Text)
    reference_document: Mapped[str | None] = mapped_column(String(100))
    warehouse_id: Mapped[int | None] = mapped_column(ForeignKey("warehouses.id"))
    procedure_log_id: Mapped[int | None] = mapped_column(BigInteger, index=True)

    created_by: Mapped[str | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    # Relaciones
    lot = relationship("Lot", back_populates="movements")
    warehouse = relationship("Warehouse")
