"""
Router principal de la API v1.
Registra todos los endpoints por módulo.
"""

from fastapi import APIRouter

from fastapi import Depends

from app.api.deps import sin_bacteriologo
from app.api.v1.endpoints import (
    alerts, audit, auth, bulk_import, catalogs, contracts, costing, dashboard, enterprise, equipment, inventory,
    kardex, lots, mapa, periods, physical_counts, procedure_logs, procedures, production, products, purchase_orders,
    invoices, notices, reagent_requests, reconciliation, reports, section_orders, site_orders, suppliers, support,
    temperatures, transfers, users, vigilance,
)

# El bacteriólogo solo usa /auth, /kardex, /requests (sus solicitudes a la bodega), /notices (avisos),
# /section-orders (pedido de su sección), /vigilance y la consulta de la estadística (deps.RUTAS_BACTERIOLOGO)
_SIN_BACT = [Depends(sin_bacteriologo)]

api_router = APIRouter()

api_router.include_router(auth.router, prefix="/auth", tags=["Autenticación"])
api_router.include_router(products.router, prefix="/products", tags=["Productos"], dependencies=_SIN_BACT)
api_router.include_router(lots.router, prefix="/lots", tags=["Lotes"], dependencies=_SIN_BACT)
api_router.include_router(inventory.router, prefix="/inventory", tags=["Inventario"], dependencies=_SIN_BACT)
api_router.include_router(procedures.router, prefix="/procedures", tags=["Procedimientos"], dependencies=_SIN_BACT)
api_router.include_router(contracts.router, prefix="/contracts", tags=["Contratos"], dependencies=_SIN_BACT)
api_router.include_router(costing.router, prefix="/costing", tags=["Costeo"], dependencies=_SIN_BACT)
api_router.include_router(procedure_logs.router, prefix="/procedure-logs", tags=["Exámenes realizados"], dependencies=_SIN_BACT)
api_router.include_router(alerts.router, prefix="/alerts", tags=["Alertas"], dependencies=_SIN_BACT)
api_router.include_router(dashboard.router, prefix="/dashboard", tags=["Dashboard"], dependencies=_SIN_BACT)
api_router.include_router(catalogs.router, prefix="/catalogs", tags=["Catálogos"], dependencies=_SIN_BACT)
api_router.include_router(reports.router, prefix="/reports", tags=["Reportes"], dependencies=_SIN_BACT)
api_router.include_router(suppliers.router, prefix="/suppliers", tags=["Proveedores"], dependencies=_SIN_BACT)
api_router.include_router(purchase_orders.router, prefix="/purchase-orders", tags=["Pedidos de compra"], dependencies=_SIN_BACT)
api_router.include_router(audit.router, prefix="/audit", tags=["Auditoría"], dependencies=_SIN_BACT)
api_router.include_router(kardex.router, prefix="/kardex", tags=["Kardex del bacteriólogo"])
api_router.include_router(reagent_requests.router, prefix="/requests", tags=["Solicitudes a la bodega"])
api_router.include_router(temperatures.router, prefix="/temperatures", tags=["Temperaturas de neveras"], dependencies=_SIN_BACT)
api_router.include_router(notices.router, prefix="/notices", tags=["Avisos de la bodega"])
api_router.include_router(section_orders.router, prefix="/section-orders", tags=["Pedido mensual por sección"])
api_router.include_router(vigilance.router, prefix="/vigilance", tags=["Reactivovigilancia"])
api_router.include_router(invoices.router, prefix="/invoices", tags=["Facturas"], dependencies=_SIN_BACT)
api_router.include_router(periods.router, prefix="/periods", tags=["Períodos"], dependencies=_SIN_BACT)
api_router.include_router(production.router, prefix="/production", tags=["Producción y estadística"], dependencies=_SIN_BACT)
api_router.include_router(enterprise.router, prefix="/enterprise", tags=["Enterprise"], dependencies=_SIN_BACT)
api_router.include_router(reconciliation.router, prefix="/reconciliation", tags=["Conciliación"], dependencies=_SIN_BACT)
api_router.include_router(transfers.router, prefix="/transfers", tags=["Traslados"], dependencies=_SIN_BACT)
api_router.include_router(mapa.router, prefix="/mapa", tags=["Mapa del sistema"], dependencies=_SIN_BACT)
api_router.include_router(physical_counts.router, prefix="/physical-counts", tags=["Conteo físico"], dependencies=_SIN_BACT)
api_router.include_router(equipment.router, prefix="/equipment", tags=["Equipos"], dependencies=_SIN_BACT)
api_router.include_router(support.router, prefix="/support", tags=["Soporte y mejoras"])
api_router.include_router(bulk_import.router, prefix="/bulk", tags=["Carga masiva"], dependencies=_SIN_BACT)
api_router.include_router(site_orders.router, prefix="/site-orders", tags=["Pedidos a sedes"], dependencies=_SIN_BACT)
api_router.include_router(users.router, prefix="/users", tags=["Usuarios"], dependencies=_SIN_BACT)
api_router.include_router(users.settings_router, prefix="/settings", tags=["Configuración"], dependencies=_SIN_BACT)
