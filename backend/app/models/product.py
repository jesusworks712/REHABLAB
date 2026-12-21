"""Modelos de productos, secciones, unidades y bodegas."""

import uuid
from datetime import datetime

from sqlalchemy import String, Boolean, Integer, Numeric, Date, ForeignKey, Text, Enum
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.utils.dates import ahora_utc


class LabSection(Base):
    __tablename__ = "lab_sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    code: Mapped[str | None] = mapped_column(String(20), unique=True)
    description: Mapped[str | None] = mapped_column(Text)
    responsible_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    # Texto del área en los informes de Enterprise ("QUIM QUIMICA"), migración 009
    enterprise_name: Mapped[str | None] = mapped_column(String(200))
    # False = el área se remite: no cuenta en pedidos ni conciliación (migración 016)
    processed_in_lab: Mapped[bool] = mapped_column(Boolean, default=True)
    # Control de ambiente (temperatura y humedad) por sección — migración 025
    tracks_environment: Mapped[bool] = mapped_column(Boolean, default=False)
    env_temp_min: Mapped[float | None] = mapped_column(Numeric(5, 2))
    env_temp_max: Mapped[float | None] = mapped_column(Numeric(5, 2))
    env_humidity_min: Mapped[float | None] = mapped_column(Numeric(5, 2))
    env_humidity_max: Mapped[float | None] = mapped_column(Numeric(5, 2))
    # 'examenes' = FEFO al registrar (estándar); 'solicitudes' = solo vía solicitudes a bodega
    inventory_mode: Mapped[str] = mapped_column(String(20), default="examenes")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    products = relationship("Product", back_populates="section")


class MeasurementUnit(Base):
    __tablename__ = "measurement_units"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    abbreviation: Mapped[str] = mapped_column(String(10), unique=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)


class Warehouse(Base):
    __tablename__ = "warehouses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    location: Mapped[str | None] = mapped_column(String(200))
    temperature_controlled: Mapped[bool] = mapped_column(Boolean, default=False)
    temperature_min: Mapped[float | None] = mapped_column(Numeric(5, 2))
    temperature_max: Mapped[float | None] = mapped_column(Numeric(5, 2))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)


class Product(Base):
    __tablename__ = "products"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    internal_code: Mapped[str | None] = mapped_column(String(50), unique=True, index=True)
    skylab_code: Mapped[str | None] = mapped_column(String(50), index=True)
    name: Mapped[str] = mapped_column(String(300), nullable=False)
    generic_name: Mapped[str | None] = mapped_column(String(300))
    brand: Mapped[str | None] = mapped_column(String(100))
    active_ingredient: Mapped[str | None] = mapped_column(String(200))
    presentation: Mapped[str | None] = mapped_column(String(200))
    concentration: Mapped[str | None] = mapped_column(String(100))

    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    unit_id: Mapped[int | None] = mapped_column(ForeignKey("measurement_units.id"))
    units_per_presentation: Mapped[float] = mapped_column(Numeric(10, 2), default=1)

    # Stock
    stock_minimum: Mapped[float] = mapped_column(Numeric(12, 4), default=0)
    stock_maximum: Mapped[float | None] = mapped_column(Numeric(12, 4))
    reorder_point: Mapped[float | None] = mapped_column(Numeric(12, 4))
    # Controles y validaciones por mes (unidad del producto): lo usa la estadística para pedido
    monthly_controls: Mapped[float] = mapped_column(Numeric(12, 4), default=0)

    # INVIMA
    invima_registry: Mapped[str | None] = mapped_column(String(100))
    invima_expiry_date: Mapped[datetime | None] = mapped_column(Date)
    invima_status: Mapped[str] = mapped_column(
        Enum("vigente", "por_vencer", "vencido", "no_aplica",
             name="invima_status", create_type=False),
        default="no_aplica"
    )

    # Clasificación
    is_reagent: Mapped[bool] = mapped_column(Boolean, default=False)
    # Tipo para agrupar el Kardex como el formato del laboratorio (migración 015); NULL = sin clasificar
    product_type: Mapped[str | None] = mapped_column(String(30))
    # Clasificación del riesgo del registro INVIMA (I, IIa, IIb, III…)
    risk_class: Mapped[str | None] = mapped_column(String(10))
    is_controlled: Mapped[bool] = mapped_column(Boolean, default=False)
    requires_refrigeration: Mapped[bool] = mapped_column(Boolean, default=False)
    storage_temperature_min: Mapped[float | None] = mapped_column(Numeric(5, 2))
    storage_temperature_max: Mapped[float | None] = mapped_column(Numeric(5, 2))

    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)

    # Relaciones
    section = relationship("LabSection", back_populates="products")
    unit = relationship("MeasurementUnit")
    lots = relationship("Lot", back_populates="product")
