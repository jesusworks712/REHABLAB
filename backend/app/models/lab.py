"""Modelos del flujo real del laboratorio (migración 006).

Equipos, Kardex del bacteriólogo, períodos contables, producción importada del Cubo de
Enterprise, estadística para pedido, conciliación mensual y traslados.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, Boolean, Date, Enum, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.dialects.postgresql import ARRAY, BYTEA, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.utils.dates import ahora_utc


def _user_fk(nullable: bool = True):
    return mapped_column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=nullable)


# ---------------------------------------------------------------- Tipos de incidente de proveedor
class IncidentType(Base):
    """Catálogo oficial de tipos de incidente (PROV0000–PROV8012). Migración 008."""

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
    synced_count_at: Mapped[datetime | None] = mapped_column()
    synced_count_name: Mapped[str | None] = mapped_column(Text)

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
    # Migración 009: 'cubo' (archivo genérico) o 'enterprise' (informe de estadísticas de Enterprise)
    source: Mapped[str] = mapped_column(String(20), default="cubo")
    enterprise_format: Mapped[str | None] = mapped_column(String(20))
    enterprise_user: Mapped[str | None] = mapped_column(String(100))
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    total_tests: Mapped[int | None] = mapped_column(Integer)
    total_orders: Mapped[int | None] = mapped_column(Integer)
    total_patient_price: Mapped[float | None] = mapped_column(Numeric(15, 2))
    sheets: Mapped[list | None] = mapped_column(JSONB)
    # Migración 010: anulada = no cuenta en ningún cálculo, pero queda en el historial
    voided_at: Mapped[datetime | None] = mapped_column()
    voided_by: Mapped[uuid.UUID | None] = _user_fk()
    void_reason: Mapped[str | None] = mapped_column(Text)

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
    # Migración 009 (Enterprise): órdenes y lo que pagaron los pacientes (no es la tarifa del contrato)
    orders: Mapped[int | None] = mapped_column(Integer)
    patient_price: Mapped[float | None] = mapped_column(Numeric(15, 2))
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


class PhysicalCount(Base):
    """Conteo físico de una bodega o nevera (migración 012; tabla physical_inventories), o de lo que
    tiene en su poder un bacteriólogo según su Kardex (`holder_user_id`, migración 016)."""

    __tablename__ = "physical_inventories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    warehouse_id: Mapped[int | None] = mapped_column(ForeignKey("warehouses.id"))
    holder_user_id: Mapped[uuid.UUID | None] = _user_fk()
    performed_date: Mapped[date] = mapped_column(Date, nullable=False)
    performed_by: Mapped[uuid.UUID | None] = _user_fk()
    status: Mapped[str] = mapped_column(String(20), default="en_proceso", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    closed_at: Mapped[datetime | None] = mapped_column()
    closed_by: Mapped[uuid.UUID | None] = _user_fk()
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)
    synced_count_at: Mapped[datetime | None] = mapped_column()
    synced_count_name: Mapped[str | None] = mapped_column(Text)

    items: Mapped[list["PhysicalCountItem"]] = relationship(back_populates="count", order_by="PhysicalCountItem.id")


class PhysicalCountItem(Base):
    """Un lote dentro del conteo: lo que dice el sistema vs lo contado (NULL = sin contar)."""

    __tablename__ = "physical_inventory_items"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    physical_inventory_id: Mapped[int] = mapped_column(ForeignKey("physical_inventories.id"), nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    lot_id: Mapped[int | None] = mapped_column(ForeignKey("lots.id"))
    system_quantity: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    counted_quantity: Mapped[float | None] = mapped_column(Numeric(12, 4))
    unit_cost: Mapped[float | None] = mapped_column(Numeric(14, 4))
    adjustment_applied: Mapped[bool] = mapped_column(Boolean, default=False)
    adjusted_at: Mapped[datetime | None] = mapped_column()
    adjusted_by: Mapped[uuid.UUID | None] = _user_fk()
    notes: Mapped[str | None] = mapped_column(Text)
    # Conteo de un bacteriólogo: el ajuste es un registro de Kardex (no mueve inventario)
    kardex_entry_id: Mapped[int | None] = mapped_column(ForeignKey("kardex_entries.id"))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    count: Mapped[PhysicalCount] = relationship(back_populates="items")


# ---------------------------------------------------------------- Bodega (migración 014)
class ReagentRequest(Base):
    """Solicitud de reactivos/insumos del bacteriólogo a la bodega (pendiente → entregada,
    rechazada o cancelada). La entrega sale de lotes concretos y entra al Kardex de quien pidió."""

    __tablename__ = "reagent_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    requested_by: Mapped[uuid.UUID] = _user_fk(False)
    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pendiente")
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    resolved_by: Mapped[uuid.UUID | None] = _user_fk()
    resolved_at: Mapped[datetime | None] = mapped_column()
    resolution_notes: Mapped[str | None] = mapped_column(Text)

    items: Mapped[list["ReagentRequestItem"]] = relationship(
        back_populates="request", order_by="ReagentRequestItem.id", cascade="all, delete-orphan")


class ReagentRequestItem(Base):
    __tablename__ = "reagent_request_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    request_id: Mapped[int] = mapped_column(ForeignKey("reagent_requests.id", ondelete="CASCADE"), nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    quantity: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    delivered_quantity: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False, default=0)

    request: Mapped[ReagentRequest] = relationship(back_populates="items")
    deliveries: Mapped[list["ReagentRequestDelivery"]] = relationship(
        back_populates="item", order_by="ReagentRequestDelivery.id", cascade="all, delete-orphan")


class ReagentRequestDelivery(Base):
    """Lo entregado de un ítem desde un lote: enlaza la salida de inventario y el ingreso al Kardex."""

    __tablename__ = "reagent_request_deliveries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("reagent_request_items.id", ondelete="CASCADE"), nullable=False)
    lot_id: Mapped[int] = mapped_column(ForeignKey("lots.id"), nullable=False)
    quantity: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    movement_id: Mapped[int | None] = mapped_column(ForeignKey("inventory_movements.id"))
    kardex_entry_id: Mapped[int | None] = mapped_column(ForeignKey("kardex_entries.id"))
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)

    item: Mapped[ReagentRequestItem] = relationship(back_populates="deliveries")


class StorageTemperatureLog(Base):
    """Lectura de temperatura de una nevera/congelador: una por día y turno (am 7:00, pm 14:00)."""

    __tablename__ = "storage_temperature_logs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    warehouse_id: Mapped[int] = mapped_column(ForeignKey("warehouses.id"), nullable=False)
    reading_date: Mapped[date] = mapped_column(Date, nullable=False)
    shift: Mapped[str] = mapped_column(String(2), nullable=False)
    temperature: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False)
    min_allowed: Mapped[float | None] = mapped_column(Numeric(5, 2))
    max_allowed: Mapped[float | None] = mapped_column(Numeric(5, 2))
    out_of_range: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    action_taken: Mapped[str | None] = mapped_column(Text)
    recorded_by: Mapped[uuid.UUID] = _user_fk(False)
    recorded_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    corrected_by: Mapped[uuid.UUID | None] = _user_fk()
    corrected_at: Mapped[datetime | None] = mapped_column()
    correction_reason: Mapped[str | None] = mapped_column(Text)


class SectionEnvironmentLog(Base):
    """Lectura de temperatura/humedad de una sección del laboratorio. Migración 025."""

    __tablename__ = "section_environment_logs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    section_id: Mapped[int] = mapped_column(ForeignKey("lab_sections.id"), nullable=False)
    reading_date: Mapped[date] = mapped_column(Date, nullable=False)
    shift: Mapped[str] = mapped_column(String(2), nullable=False)
    temperature: Mapped[float | None] = mapped_column(Numeric(5, 2))
    humidity: Mapped[float | None] = mapped_column(Numeric(5, 2))
    temp_out_of_range: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    humidity_out_of_range: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    action_taken: Mapped[str | None] = mapped_column(Text)
    recorded_by: Mapped[uuid.UUID] = _user_fk(False)
    recorded_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    corrected_by: Mapped[uuid.UUID | None] = _user_fk()
    corrected_at: Mapped[datetime | None] = mapped_column()
    correction_reason: Mapped[str | None] = mapped_column(Text)


class PurchaseInvoice(Base):
    """Factura o remisión que sube la bodega (archivo en la base, entra en los backups). Migración 015."""

    __tablename__ = "purchase_invoices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    purchase_order_id: Mapped[int | None] = mapped_column(ForeignKey("purchase_orders.id"))
    invoice_number: Mapped[str | None] = mapped_column(String(50))
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[bytes] = mapped_column(BYTEA, nullable=False, deferred=True)
    notes: Mapped[str | None] = mapped_column(Text)
    uploaded_by: Mapped[uuid.UUID] = _user_fk(False)
    uploaded_at: Mapped[datetime] = mapped_column(default=ahora_utc)


class SupplyNotice(Base):
    """Aviso entre roles: «se está acabando» (bacteriólogo → bodega), «hace falta pedir» (bodega →
    coordinación y estadística), «llegó factura»… Abierto → atendido con respuesta. Migración 015."""

    __tablename__ = "supply_notices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    priority: Mapped[str] = mapped_column(String(10), nullable=False, default="normal")
    target_roles: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"))
    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    purchase_order_id: Mapped[int | None] = mapped_column(ForeignKey("purchase_orders.id"))
    invoice_id: Mapped[int | None] = mapped_column(ForeignKey("purchase_invoices.id"))
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("supply_notices.id"))
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="abierto")
    created_by: Mapped[uuid.UUID] = _user_fk(False)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    attended_by: Mapped[uuid.UUID | None] = _user_fk()
    attended_at: Mapped[datetime | None] = mapped_column()
    response: Mapped[str | None] = mapped_column(Text)


# ---------------------------------------------------------------- Respuestas de la Dra. Pilar (migración 016)
class SectionOrder(Base):
    """Pedido mensual de una sección (formato de pedido AD-LAB-FP-25): lo arma el bacteriólogo,
    lo revisa la coordinadora después del inventario y estadística lo convierte en pedidos de compra.
    borrador → enviado → revisado → consolidado (o cancelado)."""

    __tablename__ = "section_orders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    number: Mapped[str] = mapped_column(String(20), nullable=False, unique=True)
    period: Mapped[str] = mapped_column(String(7), nullable=False)
    section_id: Mapped[int] = mapped_column(ForeignKey("lab_sections.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="borrador")
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID] = _user_fk(False)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)
    submitted_at: Mapped[datetime | None] = mapped_column()
    submitted_by: Mapped[uuid.UUID | None] = _user_fk()
    reviewed_at: Mapped[datetime | None] = mapped_column()
    reviewed_by: Mapped[uuid.UUID | None] = _user_fk()
    review_notes: Mapped[str | None] = mapped_column(Text)
    consolidated_at: Mapped[datetime | None] = mapped_column()
    consolidated_by: Mapped[uuid.UUID | None] = _user_fk()
    cancel_reason: Mapped[str | None] = mapped_column(Text)

    items: Mapped[list["SectionOrderItem"]] = relationship(
        back_populates="order", order_by="SectionOrderItem.id", cascade="all, delete-orphan")


class SectionOrderItem(Base):
    """Un producto del pedido de sección, en presentaciones (cajas o kits)."""

    __tablename__ = "section_order_items"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    section_order_id: Mapped[int] = mapped_column(ForeignKey("section_orders.id"), nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    suggested_quantity: Mapped[float | None] = mapped_column(Numeric(12, 2))
    requested_quantity: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False)
    approved_quantity: Mapped[float | None] = mapped_column(Numeric(12, 2))
    notes: Mapped[str | None] = mapped_column(Text)

    order: Mapped[SectionOrder] = relationship(back_populates="items")
    product = relationship("Product")


class ReagentVigilanceEvent(Base):
    """Evento de reactivovigilancia con un reactivo o insumo (informe a la Secretaría de Salud y al
    INVIMA). Nunca guarda datos de pacientes. abierto → en_analisis → reportado → cerrado."""

    __tablename__ = "reagent_vigilance_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(20), nullable=False, unique=True)
    event_date: Mapped[date] = mapped_column(Date, nullable=False)
    detected_by: Mapped[uuid.UUID | None] = _user_fk()
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"))
    product_name: Mapped[str] = mapped_column(String(300), nullable=False)
    lot_id: Mapped[int | None] = mapped_column(ForeignKey("lots.id"))
    lot_number: Mapped[str | None] = mapped_column(String(100))
    expiry_date: Mapped[date | None] = mapped_column(Date)
    invima_registry: Mapped[str | None] = mapped_column(String(100))
    brand: Mapped[str | None] = mapped_column(String(150))
    supplier_id: Mapped[int | None] = mapped_column(ForeignKey("suppliers.id"))
    section_id: Mapped[int | None] = mapped_column(ForeignKey("lab_sections.id"))
    event_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    severity: Mapped[str] = mapped_column(String(10), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    affected_results: Mapped[bool] = mapped_column(Boolean, default=False)
    actions_taken: Mapped[str | None] = mapped_column(Text)
    analysis: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="abierto")
    reported_invima_at: Mapped[date | None] = mapped_column(Date)
    invima_reference: Mapped[str | None] = mapped_column(String(100))
    reported_secretaria_at: Mapped[date | None] = mapped_column(Date)
    secretaria_reference: Mapped[str | None] = mapped_column(String(100))
    closed_at: Mapped[datetime | None] = mapped_column()
    closed_by: Mapped[uuid.UUID | None] = _user_fk()
    created_by: Mapped[uuid.UUID] = _user_fk(False)
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)
    synced_count_at: Mapped[datetime | None] = mapped_column()
    synced_count_name: Mapped[str | None] = mapped_column(Text)


# ---------------------------------------------------------------- Kardex digital de bodega (017)
class WarehouseKardexDraft(Base):
    """Borrador del Kardex mensual de bodega (AD-LAB-FOK-01). Migración 017."""

    __tablename__ = "warehouse_kardex_drafts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    period: Mapped[str] = mapped_column(String(7), nullable=False, unique=True)
    rows: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="borrador")
    created_by: Mapped[uuid.UUID | None] = _user_fk()
    updated_by: Mapped[uuid.UUID | None] = _user_fk()
    created_at: Mapped[datetime] = mapped_column(default=ahora_utc)
    updated_at: Mapped[datetime] = mapped_column(default=ahora_utc, onupdate=ahora_utc)

