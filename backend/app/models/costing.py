"""Modelos de costos indirectos y asignación a procedimientos."""

from datetime import datetime, date

from sqlalchemy import String, Integer, Numeric, Boolean, Date, ForeignKey, Text, Enum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.utils.dates import ahora_utc


class OverheadCost(Base):
    __tablename__ = "overhead_costs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    cost_type: Mapped[str] = mapped_column(
        Enum("directo", "indirecto", "mano_de_obra",
             name="cost_type", create_type=False),
        nullable=False
    )
    category: Mapped[str] = mapped_column(
        Enum("mano_de_obra", "servicios_publicos", "depreciacion_equipos", "mantenimiento", "administrativos",
             name="overhead_category", create_type=False),
        nullable=False, default="administrativos"
    )
    monthly_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    position: Mapped[str | None] = mapped_column(String(100))
    monthly_hours: Mapped[float | None] = mapped_column(Numeric(6, 1))
    hourly_rate: Mapped[float | None] = mapped_column(Numeric(10, 2))
    allocation_method: Mapped[str] = mapped_column(String(50), default="proportional")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    effective_from: Mapped[date] = mapped_column(Date, default=date.today)
    effective_to: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)


class ProcedureOverheadAllocation(Base):
    __tablename__ = "procedure_overhead_allocation"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    procedure_id: Mapped[int] = mapped_column(ForeignKey("procedures.id"), nullable=False)
    overhead_cost_id: Mapped[int] = mapped_column(ForeignKey("overhead_costs.id"), nullable=False)
    allocated_amount_per_test: Mapped[float | None] = mapped_column(Numeric(14, 6))
    allocation_percentage: Mapped[float | None] = mapped_column(Numeric(5, 2))
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    # Relaciones
    procedure = relationship("Procedure")
    overhead_cost = relationship("OverheadCost")
