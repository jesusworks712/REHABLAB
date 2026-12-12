"""Referencias SQLAlchemy Core a las vistas de la base de datos.

Las vistas (mv_current_stock, vw_kardex) no tienen modelo ORM; estas
definiciones permiten consultarlas con el query builder en lugar de SQL crudo.
Deben coincidir con las columnas definidas en database/schema.sql.
"""

from sqlalchemy import BigInteger, Date, DateTime, Integer, Numeric, String, column, table
from sqlalchemy.dialects.postgresql import ENUM

# Tipo nativo: comparar el ENUM contra VARCHAR falla en PostgreSQL
MOVEMENT_TYPE = ENUM(
    "entrada", "salida", "ajuste_entrada", "ajuste_salida", "devolucion", "traslado_salida", "traslado_entrada",
    name="movement_type", create_type=False,
)

mv_current_stock = table(
    "mv_current_stock",
    column("product_id", Integer),
    column("internal_code", String),
    column("product_name", String),
    column("section_id", Integer),
    column("section_name", String),
    column("stock_minimum", Numeric),
    column("stock_maximum", Numeric),
    column("total_stock", Numeric),
    column("active_lots", BigInteger),
    column("nearest_expiry", Date),
    column("weighted_avg_cost", Numeric),
)

vw_kardex = table(
    "vw_kardex",
    column("product_id", Integer),
    column("product_name", String),
    column("internal_code", String),
    column("lot_number", String),
    column("movement_id", BigInteger),
    column("movement_type", MOVEMENT_TYPE),
    column("quantity", Numeric),
    column("unit_cost_at_movement", Numeric),
    column("total_value", Numeric),
    column("reference_document", String),
    column("reason", String),
    column("performed_by", String),
    column("movement_date", DateTime(timezone=True)),
    # Migración 018
    column("warehouse_name", String),
    column("supplier_name", String),
    column("section_name", String),
    column("lot_expiry_date", Date),
)

vw_expiring_lots = table(
    "vw_expiring_lots",
    column("product_id", Integer),
    column("product_name", String),
    column("internal_code", String),
    column("lot_id", Integer),
    column("lot_number", String),
    column("expiry_date", Date),
    column("current_quantity", Numeric),
    column("unit_cost", Numeric),
    column("value_at_risk", Numeric),
    column("days_until_expiry", Integer),
    column("warehouse_name", String),
    column("urgency", String),
)
