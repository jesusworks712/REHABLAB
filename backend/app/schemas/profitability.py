"""Schemas de rentabilidad (datos reales de procedure_logs) y dashboard gerencial."""

from datetime import date

from pydantic import BaseModel


class ProfitRow(BaseModel):
    """Totales de un grupo de exámenes realizados (con tarifa)."""

    exams: int
    revenue: float  # Σ tarifa cobrada
    cost: float  # Σ costo guardado al registrar
    margin: float
    margin_percentage: float | None


class ProcedureProfit(ProfitRow):
    procedure_id: int
    cups_code: str
    procedure_name: str


class ContractProfitability(BaseModel):
    contract_id: int
    entity_name: str
    fecha_inicio: date | None
    fecha_fin: date | None
    procedures: list[ProcedureProfit]
    totals: ProfitRow
    # Exámenes bajo el contrato sin tarifa pactada (no suman ingreso ni margen)
    exams_without_rate: int


class ContractProfit(ProfitRow):
    contract_id: int
    entity_name: str


class GlobalProfitability(BaseModel):
    fecha_inicio: date | None
    fecha_fin: date | None
    contracts: list[ContractProfit]
    totals: ProfitRow
    # Exámenes particulares o sin tarifa: tienen costo pero no ingreso registrado
    exams_without_rate: int
    cost_without_rate: float


class LossProcedure(BaseModel):
    procedure_id: int
    cups_code: str
    procedure_name: str
    contract_id: int
    entity_name: str
    exams: int
    avg_cost: float
    avg_rate: float
    margin: float  # total del periodo (negativo)
    margin_percentage: float


class MonthPoint(BaseModel):
    month: str  # YYYY-MM
    exams: int
    revenue: float
    cost: float
    margin: float
    margin_percentage: float | None


# --- Dashboard ---

class Comparison(BaseModel):
    current: float
    previous: float | None  # mismo periodo del mes anterior


class ManagementKPIs(BaseModel):
    inventory_value: float
    low_stock_products: int
    expiring_lots_30d: int
    value_at_risk_30d: float
    active_alerts: int
    critical_alerts: int
    # None para roles sin acceso a información financiera
    month_margin: Comparison | None
    month_revenue: Comparison | None
    month_exams: Comparison
    exams_today: int
    exams_week: int


class TopProcedure(BaseModel):
    procedure_id: int
    cups_code: str
    procedure_name: str
    exams: int
    cost: float
    margin: float | None
    margin_percentage: float | None


class CostDistribution(BaseModel):
    procedure_id: int
    source: str  # 'real' (promedio de exámenes registrados) o 'estimado'
    exams: int
    direct: float
    labor: float
    overhead: float
    direct_pct: float
    labor_pct: float
    overhead_pct: float


class SectionValue(BaseModel):
    section: str
    value: float
    products: int


class ExpiringLot(BaseModel):
    product_id: int
    product_name: str
    lot_id: int
    lot_number: str
    expiry_date: date
    days_until_expiry: int  # negativo = vencido sin descartar
    current_quantity: float
    unit: str | None = None
    unit_cost: float | None = None
    value_at_risk: float  # cantidad × costo unitario del lote
    warehouse_name: str | None


class PendingActions(BaseModel):
    purchase_orders: int = 0
    transfers: int = 0
    requests: int = 0
    missing_recipes: int = 0


class DashboardOverview(BaseModel):
    kpis: ManagementKPIs
    profit_by_contract: list[ContractProfit]
    exam_trend: list[MonthPoint]
    loss_procedures: list[LossProcedure]
    expiring_lots: list[ExpiringLot]  # vencidos con existencias + vencen en ≤ 90 días, más urgente primero
    expiring_value_90d: float = 0  # valor de los que vencen en ≤ 90 días (aún no vencidos)
    expired_value: float = 0  # valor de los ya vencidos sin descartar: pérdida
    pending: PendingActions = PendingActions()
