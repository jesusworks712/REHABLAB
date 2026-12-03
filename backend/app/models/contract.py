"""Modelos de contratos con EPS y tarifas pactadas."""

from datetime import datetime, date

from sqlalchemy import String, Integer, Numeric, Date, ForeignKey, Text, Enum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.utils.dates import ahora_utc


class Contract(Base):
    __tablename__ = "contracts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    entity_name: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    entity_nit: Mapped[str | None] = mapped_column(String(20))
    contract_number: Mapped[str | None] = mapped_column(String(100))
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(
        Enum("activo", "suspendido", "vencido", "terminado",
             name="contract_status", create_type=False),
        default="activo", index=True
    )
    contact_name: Mapped[str | None] = mapped_column(String(200))
    contact_phone: Mapped[str | None] = mapped_column(String(50))
    contact_email: Mapped[str | None] = mapped_column(String(255))
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)

    # Relaciones
    rates = relationship("ContractProcedureRate", back_populates="contract")


class ContractProcedureRate(Base):
    __tablename__ = "contract_procedure_rates"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    contract_id: Mapped[int] = mapped_column(ForeignKey("contracts.id"), nullable=False, index=True)
    procedure_id: Mapped[int] = mapped_column(ForeignKey("procedures.id"), nullable=False, index=True)
    agreed_rate: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, default=date.today)
    effective_to: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    # Relaciones
    contract = relationship("Contract", back_populates="rates")
    procedure = relationship("Procedure")
