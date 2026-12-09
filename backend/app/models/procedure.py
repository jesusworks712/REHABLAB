"""Modelos de procedimientos CUPS, recetas y registro de ejecución."""

from datetime import datetime

from sqlalchemy import String, Integer, BigInteger, Numeric, Boolean, ForeignKey, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy import DateTime

from app.core.database import Base
from app.utils.dates import ahora_utc


class Procedure(Base):
    __tablename__ = "procedures"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    cups_code: Mapped[str] = mapped_column(String(20), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    estimated_minutes: Mapped[int | None] = mapped_column(Integer)
    requires_specialist: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # Creado solo al importar Enterprise un CUPS desconocido: falta revisarlo (migración 009)
    needs_review: Mapped[bool] = mapped_column(Boolean, default=False)
    # Controles/calibraciones/validaciones por mes del examen, en pruebas (migración 010)
    monthly_controls: Mapped[int] = mapped_column(Integer, default=0)
    # Reactivo principal para el plan de compras; None = automático (migración 010)
    main_product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"))
    # False = se remite a otro laboratorio: no cuenta en pedidos ni conciliación (migración 016)
    processed_in_lab: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)

    # Relaciones
    section = relationship("LabSection")
    recipes = relationship("ProcedureRecipe", back_populates="procedure")


class ProcedureRecipe(Base):
    __tablename__ = "procedure_recipes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    procedure_id: Mapped[int] = mapped_column(ForeignKey("procedures.id"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    quantity_per_test: Mapped[float] = mapped_column(Numeric(12, 6), nullable=False)
    unit_id: Mapped[int | None] = mapped_column(ForeignKey("measurement_units.id"))
    is_required: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)

    # Relaciones
    procedure = relationship("Procedure", back_populates="recipes")
    product = relationship("Product")
    unit = relationship("MeasurementUnit")


class ProcedureLog(Base):
    __tablename__ = "procedure_logs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    procedure_id: Mapped[int] = mapped_column(ForeignKey("procedures.id"), nullable=False, index=True)
    contract_id: Mapped[int | None] = mapped_column(ForeignKey("contracts.id"), index=True)
    patient_identifier: Mapped[str | None] = mapped_column(String(50))
    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))

    performed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=ahora_utc)
    performed_by: Mapped[str | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))

    direct_material_cost: Mapped[float | None] = mapped_column(Numeric(14, 4))
    labor_cost: Mapped[float | None] = mapped_column(Numeric(14, 4))
    overhead_cost: Mapped[float | None] = mapped_column(Numeric(14, 4))
    total_cost: Mapped[float | None] = mapped_column(Numeric(14, 4))
    agreed_rate: Mapped[float | None] = mapped_column(Numeric(14, 2))
    margin: Mapped[float | None] = mapped_column(Numeric(14, 4))
    margin_percentage: Mapped[float | None] = mapped_column(Numeric(7, 4))

    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    # Relaciones
    procedure = relationship("Procedure")
    contract = relationship("Contract")
    consumption_details = relationship("ProcedureConsumptionDetail", back_populates="procedure_log")


class ProcedureConsumptionDetail(Base):
    __tablename__ = "procedure_consumption_detail"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    procedure_log_id: Mapped[int] = mapped_column(ForeignKey("procedure_logs.id"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    lot_id: Mapped[int] = mapped_column(ForeignKey("lots.id"), nullable=False, index=True)
    quantity_consumed: Mapped[float] = mapped_column(Numeric(12, 6), nullable=False)
    unit_cost: Mapped[float] = mapped_column(Numeric(14, 4), nullable=False)
    total_cost: Mapped[float] = mapped_column(Numeric(14, 4), nullable=False)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    # Relaciones
    procedure_log = relationship("ProcedureLog", back_populates="consumption_details")
    product = relationship("Product")
    lot = relationship("Lot")
