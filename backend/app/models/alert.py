"""Modelo de alertas del sistema."""

from datetime import datetime

from sqlalchemy import String, Integer, BigInteger, ForeignKey, Text, Enum
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy import DateTime

from app.core.database import Base
from app.utils.dates import ahora_utc


class Alert(Base):
    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    alert_type: Mapped[str] = mapped_column(
        Enum("vencimiento_lote", "stock_minimo", "stock_maximo",
             "vencimiento_invima", "sin_movimiento", "vencimiento_contrato",
             name="alert_type", create_type=False),
        nullable=False
    )
    severity: Mapped[str] = mapped_column(
        Enum("info", "warning", "high", "critical",
             name="alert_severity", create_type=False),
        default="warning"
    )
    status: Mapped[str] = mapped_column(
        Enum("activa", "leida", "resuelta", "ignorada",
             name="alert_status", create_type=False),
        default="activa", index=True
    )
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"), index=True)
    lot_id: Mapped[int | None] = mapped_column(ForeignKey("lots.id"))
    contract_id: Mapped[int | None] = mapped_column(ForeignKey("contracts.id"))
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    action_taken: Mapped[str | None] = mapped_column(Text)
    resolved_by: Mapped[str | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    # Relaciones
    product = relationship("Product")
    lot = relationship("Lot")
