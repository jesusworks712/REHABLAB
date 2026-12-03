"""Modelos del flujo real del laboratorio (migración 006).

Equipos, Kardex del bacteriólogo, períodos contables, producción importada del Cubo de
Enterprise, estadística para pedido, conciliación mensual y traslados.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, Boolean, Date, Enum, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.utils.dates import ahora_utc


def _user_fk(nullable: bool = True):
    return mapped_column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=nullable)


# ---------------------------------------------------------------- Incidentes de proveedor (SKYLAB)
class IncidentType(Base):
    """Catálogo oficial de tipos de incidente de SKYLAB (PROV0000–PROV8012). Migración 008."""

    __tablename__ = "incident_types"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(10), nullable=False, unique=True)
    category: Mapped[str] = mapped_column(String(20), nullable=False)  # Oportunidad, Calidad, Ninguno
    sub_criterion: Mapped[str] = mapped_column(Text, nullable=False)
    observations: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)


# ---------------------------------------------------------------- Equipos
class LabEquipment(Base):
    __tablename__ = "lab_equipment"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    section_id: Mapped[int] = mapped_column(ForeignKey("lab_sections.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    brand: Mapped[str | None] = mapped_column(String(100))
    model: Mapped[str | None] = mapped_column(String(100))
    serial_number: Mapped[str | None] = mapped_column(String(100))
    notes: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)

    section = relationship("LabSection")
    procedures = relationship("EquipmentProcedure", cascade="all, delete-orphan", back_populates="equipment")


class EquipmentProcedure(Base):
    __tablename__ = "equipment_procedures"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    equipment_id: Mapped[int] = mapped_column(ForeignKey("lab_equipment.id", ondelete="CASCADE"), nullable=False)
    procedure_id: Mapped[int] = mapped_column(ForeignKey("procedures.id"), nullable=False)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    equipment = relationship("LabEquipment", back_populates="procedures")
    procedure = relationship("Procedure")


# ---------------------------------------------------------------- Bacteriólogos
class BacteriologistSection(Base):
    __tablename__ = "bacteriologist_sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[uuid.UUID] = _user_fk(False)
    section_id: Mapped[int] = mapped_column(ForeignKey("lab_sections.id"), nullable=False)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)
    assigned_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    section = relationship("LabSection")


class KardexEntry(Base):
    __tablename__ = "kardex_entries"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[uuid.UUID] = _user_fk(False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    lot_id: Mapped[int | None] = mapped_column(ForeignKey("lots.id"))
    entry_date: Mapped[date] = mapped_column(Date, nullable=False)
    entry_type: Mapped[str] = mapped_column(String(20), nullable=False)
    quantity: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID] = _user_fk(False)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    voided_at: Mapped[datetime | None]
    voided_by: Mapped[uuid.UUID | None] = _user_fk()
    void_reason: Mapped[str | None] = mapped_column(Text)

    product = relationship("Product")
    lot = relationship("Lot")


# ---------------------------------------------------------------- Períodos y producción
class AccountingPeriod(Base):
    __tablename__ = "accounting_periods"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    month: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="abierto")
    closed_by: Mapped[uuid.UUID | None] = _user_fk()
    closed_at: Mapped[datetime | None]
    reopened_by: Mapped[uuid.UUID | None] = _user_fk()
    reopened_at: Mapped[datetime | None]
    reopen_reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)


class ProductionImport(Base):
    __tablename__ = "production_imports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    period_id: Mapped[int] = mapped_column(ForeignKey("accounting_periods.id"), nullable=False)
    import_date: Mapped[datetime] = mapped_column(default=ahora_utc)
    file_name: Mapped[str | None] = mapped_column(String(200))
    total_records: Mapped[int] = mapped_column(Integer, default=0)
    unmatched_records: Mapped[int] = mapped_column(Integer, default=0)
    imported_by: Mapped[uuid.UUID | None] = _user_fk()
    notes: Mapped[str | None] = mapped_column(Text)

    period = relationship("AccountingPeriod")


class ProductionRecord(Base):
    __tablename__ = "production_records"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    import_id: Mapped[int] = mapped_column(ForeignKey("production_imports.id", ondelete="CASCADE"), nullable=False)
    procedure_id: Mapped[int | None] = mapped_column(ForeignKey("procedures.id"))
    cups_code: Mapped[str | None] = mapped_column(String(20))
    test_name: Mapped[str | None] = mapped_column(String(300))
    contract_id: Mapped[int | None] = mapped_column(ForeignKey("contracts.id"))
    contract_name: Mapped[str | None] = mapped_column(String(200))
    site: Mapped[str | None] = mapped_column(String(100))
    sample_status: Mapped[str | None] = mapped_column(String(100))
    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    unit_price: Mapped[float | None] = mapped_column(Numeric(14, 2))
    performed_date: Mapped[date | None] = mapped_column(Date)
    order_number: Mapped[str | None] = mapped_column(String(50))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)


class OrderingStatistic(Base):
    __tablename__ = "ordering_statistics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    section_name: Mapped[str | None] = mapped_column(String(100))
    months_data: Mapped[dict] = mapped_column(JSONB, default=dict)
    sum_last_5_months: Mapped[float | None] = mapped_column(Numeric(14, 4))
    avg_last_3_months: Mapped[float | None] = mapped_column(Numeric(14, 4))
    additional_20_percent: Mapped[float | None] = mapped_column(Numeric(14, 4))
    controls_validations: Mapped[float] = mapped_column(Numeric(14, 4), default=0)
    total_suggested: Mapped[float | None] = mapped_column(Numeric(14, 4))
    yield_per_presentation: Mapped[float | None] = mapped_column(Numeric(10, 2))
    suggested_order_quantity: Mapped[float | None] = mapped_column(Numeric(10, 2))
    useful_stock: Mapped[float | None] = mapped_column(Numeric(14, 4))
    pending_in_orders: Mapped[float | None] = mapped_column(Numeric(14, 4))
    to_order: Mapped[float | None] = mapped_column(Numeric(10, 2))
    status: Mapped[str] = mapped_column(String(30), default="calculado")
    order_notes: Mapped[str | None] = mapped_column(Text)
    calculated_by: Mapped[uuid.UUID | None] = _user_fk()
    calculated_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    calculated_for_period: Mapped[str] = mapped_column(String(7), nullable=False)

    product = relationship("Product")


class MonthlyReconciliation(Base):
    __tablename__ = "monthly_reconciliations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    period_id: Mapped[int] = mapped_column(ForeignKey("accounting_periods.id"), nullable=False)
    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    expected_consumption: Mapped[float] = mapped_column(Numeric(12, 4), default=0)
    actual_consumption: Mapped[float] = mapped_column(Numeric(12, 4), default=0)
    difference: Mapped[float] = mapped_column(Numeric(12, 4), default=0)
    unit_cost: Mapped[float | None] = mapped_column(Numeric(14, 4))
    production_source: Mapped[str | None] = mapped_column(String(20))
    justification_category: Mapped[str | None] = mapped_column(String(30))
    justification: Mapped[str | None] = mapped_column(Text)
    justified_by: Mapped[uuid.UUID | None] = _user_fk()
    justified_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    product = relationship("Product")
    section = relationship("LabSection")


# ---------------------------------------------------------------- Traslados
TRANSFER_STATUSES = ("pendiente", "confirmado", "rechazado")


class SectionTransfer(Base):
    __tablename__ = "section_transfers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    lot_id: Mapped[int] = mapped_column(ForeignKey("lots.id"), nullable=False)
    destination_lot_id: Mapped[int | None] = mapped_column(ForeignKey("lots.id"))
    from_warehouse_id: Mapped[int | None] = mapped_column(ForeignKey("warehouses.id"))
    to_warehouse_id: Mapped[int] = mapped_column(ForeignKey("warehouses.id"), nullable=False)
    from_section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    to_section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    quantity: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    status: Mapped[str] = mapped_column(Enum(*TRANSFER_STATUSES, name="transfer_status", create_type=False), default="pendiente")
    requested_by: Mapped[uuid.UUID | None] = _user_fk()
    confirmed_by: Mapped[uuid.UUID | None] = _user_fk()
    confirmed_at: Mapped[datetime | None]
    rejection_reason: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    lot = relationship("Lot", foreign_keys=[lot_id])
