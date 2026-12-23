import { lazy } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom';

import ProtectedRoute from '@/components/auth/ProtectedRoute';
import RequireRole from '@/components/auth/RequireRole';
import MainLayout from '@/components/ui/MainLayout';
import { useAuth } from '@/hooks/useAuth';
import { homePath, permissions } from '@/lib/permissions';
import DashboardPage from '@/pages/DashboardPage';
import LoginPage from '@/pages/LoginPage';
import ProductListPage from '@/pages/ProductListPage';


// Code splitting: cada página se carga solo cuando el usuario la visita.
// Las tres de arriba (Dashboard, Login, Productos) van eager porque son las
// más frecuentes y la carga inicial no aumenta mucho.
const AlertsPage = lazy(() => import('@/pages/AlertsPage'));
const AuditLogPage = lazy(() => import('@/pages/AuditLogPage'));
const BulkImportPage = lazy(() => import('@/pages/BulkImportPage'));
const ContractDetailPage = lazy(() => import('@/pages/ContractDetailPage'));
const ContractFormPage = lazy(() => import('@/pages/ContractFormPage'));
const ContractListPage = lazy(() => import('@/pages/ContractListPage'));
const CostingPage = lazy(() => import('@/pages/CostingPage'));
const EquipmentPage = lazy(() => import('@/pages/EquipmentPage'));
const ExamHistoryPage = lazy(() => import('@/pages/ExamHistoryPage'));
const ExamRegistrationPage = lazy(() => import('@/pages/ExamRegistrationPage'));
const InventoryMovementsPage = lazy(() => import('@/pages/InventoryMovementsPage'));
const KardexOverviewPage = lazy(() => import('@/pages/KardexOverviewPage'));
const LotListPage = lazy(() => import('@/pages/LotListPage'));
const MyKardexPage = lazy(() => import('@/pages/MyKardexPage'));
const OverheadCostsPage = lazy(() => import('@/pages/OverheadCostsPage'));
const PeriodsPage = lazy(() => import('@/pages/PeriodsPage'));
const ProcedureDetailPage = lazy(() => import('@/pages/ProcedureDetailPage'));
const RecipeEditorPage = lazy(() => import('@/pages/RecipeEditorPage'));
const ProcedureFormPage = lazy(() => import('@/pages/ProcedureFormPage'));
const ProcedureListPage = lazy(() => import('@/pages/ProcedureListPage'));
const ProductDetailPage = lazy(() => import('@/pages/ProductDetailPage'));
const ProductFormPage = lazy(() => import('@/pages/ProductFormPage'));
const ProductionImportPage = lazy(() => import('@/pages/ProductionImportPage'));
const ProductionSummaryPage = lazy(() => import('@/pages/ProductionSummaryPage'));
const PurchaseOrderApprovalPage = lazy(() => import('@/pages/PurchaseOrderApprovalPage'));
const PurchaseOrderDetailPage = lazy(() => import('@/pages/PurchaseOrderDetailPage'));
const PurchaseOrderFormPage = lazy(() => import('@/pages/PurchaseOrderFormPage'));
const PurchaseOrderListPage = lazy(() => import('@/pages/PurchaseOrderListPage'));
const ReconciliationPage = lazy(() => import('@/pages/ReconciliationPage'));
const ReportsPage = lazy(() => import('@/pages/ReportsPage'));
const SettingsPage = lazy(() => import('@/pages/SettingsPage'));
const StatisticsPage = lazy(() => import('@/pages/StatisticsPage'));
const EnterpriseCupsPage = lazy(() => import('@/pages/EnterpriseCupsPage'));
const EnterpriseImportPage = lazy(() => import('@/pages/EnterpriseImportPage'));
const PortafolioPage = lazy(() => import('@/pages/PortafolioPage'));
const PurchasePlanPage = lazy(() => import('@/pages/PurchasePlanPage'));
const SupplierDetailPage = lazy(() => import('@/pages/SupplierDetailPage'));
const SupplierFormPage = lazy(() => import('@/pages/SupplierFormPage'));
const SupplierIncidentsPage = lazy(() => import('@/pages/SupplierIncidentsPage'));
const SupplierListPage = lazy(() => import('@/pages/SupplierListPage'));
const TransferPage = lazy(() => import('@/pages/TransferPage'));
const PhysicalCountsPage = lazy(() => import('@/pages/PhysicalCountsPage'));
const PhysicalCountDetailPage = lazy(() => import('@/pages/PhysicalCountDetailPage'));
const AvisosPage = lazy(() => import('@/pages/bodega/AvisosPage'));
const SolicitudesPage = lazy(() => import('@/pages/bodega/SolicitudesPage'));
const FacturasPage = lazy(() => import('@/pages/bodega/FacturasPage'));
const KardexBodegaPage = lazy(() => import('@/pages/bodega/KardexBodegaPage'));
const SemaforoPage = lazy(() => import('@/pages/bodega/SemaforoPage'));
const TemperaturasPage = lazy(() => import('@/pages/bodega/TemperaturasPage'));
const UsersPage = lazy(() => import('@/pages/UsersPage'));
const SectionOrdersPage = lazy(() => import('@/pages/SectionOrdersPage'));
const SectionOrderDetailPage = lazy(() => import('@/pages/SectionOrderDetailPage'));
const SiteOrderListPage = lazy(() => import('@/pages/SiteOrderListPage'));
const SiteOrderFormPage = lazy(() => import('@/pages/SiteOrderFormPage'));
const SiteOrderDetailPage = lazy(() => import('@/pages/SiteOrderDetailPage'));
const VigilancePage = lazy(() => import('@/pages/VigilancePage'));
const SoportePage = lazy(() => import('@/pages/SoportePage'));
const MapaPage = lazy(() => import('@/pages/mapa/MapaPage'));

/** Inicio: dashboard para quien lo ve; los demás van a su página principal. */
function Home() {
  const { user } = useAuth();
  if (!user) return null;
  return permissions.viewDashboard(user.role) ? <DashboardPage /> : <Navigate to={homePath(user.role)} replace />;
}

/** Alias en español de la página de incidentes del proveedor. */
function SupplierIncidentsRedirect() {
  const { id } = useParams();
  return <Navigate to={`/suppliers/${id}/incidentes`} replace />;
}

function NotFound() {
  return (
    <div className="py-20 text-center">
      <p className="text-lg font-medium text-slate-800">Página no encontrada</p>
      <Link to="/" className="mt-3 inline-block text-primary-600 hover:underline">
        Volver al inicio
      </Link>
    </div>
  );
}

/** Abreviatura: página visible solo para los roles que cumplen `check`. */
const only = (check: Check, page: ReactNode) => <RequireRole allowed={check}>{page}</RequireRole>;
type Check = (role: import('@/types').UserRole | undefined) => boolean;

export default function App() {
  const { isAuthenticated } = useAuth();
  const p = permissions;

  return (
    <Routes>
      <Route path="/login" element={isAuthenticated ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<MainLayout />}>
          <Route index element={<Home />} />
          <Route path="productos" element={only(p.viewInventory, <ProductListPage />)} />
          <Route path="productos/nuevo" element={only(p.editProducts, <ProductFormPage key="nuevo" />)} />
          <Route path="productos/:id" element={only(p.viewInventory, <ProductDetailPage />)} />
          <Route path="productos/:id/editar" element={only(p.editProducts, <ProductFormPage key="editar" />)} />
          <Route path="movimientos" element={only(p.viewInventory, <InventoryMovementsPage />)} />
          <Route path="alertas" element={only(p.viewInventory, <AlertsPage />)} />
          <Route path="inventario/lotes" element={only(p.viewInventory, <LotListPage />)} />
          <Route path="inventario/traslados" element={only(p.transfers, <TransferPage />)} />
          <Route path="mapa" element={only(p.viewMap, <MapaPage />)} />
          <Route path="inventario/conteos" element={only(p.viewInventory, <PhysicalCountsPage />)} />
          <Route path="inventario/conteos/:id" element={only(p.viewInventory, <PhysicalCountDetailPage />)} />
          <Route path="avisos" element={only(p.viewNotices, <AvisosPage />)} />
          <Route path="facturas" element={only((r) => p.viewOrders(r) && r !== 'bacteriologo', <FacturasPage />)} />
          <Route path="inventario/semaforo" element={only(p.viewInventory, <SemaforoPage />)} />
          <Route path="bodega/solicitudes" element={only(p.viewRequests, <SolicitudesPage />)} />
          <Route path="bodega/kardex" element={only(p.viewWarehouseKardex, <KardexBodegaPage />)} />
          <Route path="inventario/temperaturas" element={only(p.viewTemperatures, <TemperaturasPage />)} />
          <Route path="inventario/carga-masiva" element={only(p.bulkImport, <BulkImportPage />)} />
          <Route path="kardex" element={only(p.viewKardex, <MyKardexPage />)} />
          <Route path="kardex/resumen" element={only(p.superviseKardex, <KardexOverviewPage />)} />
          <Route path="produccion/importar" element={only(p.production, <ProductionImportPage />)} />
          <Route path="produccion/resumen" element={only(p.viewProduction, <ProductionSummaryPage />)} />
          <Route path="produccion/estadistica" element={only(p.viewStatistics, <StatisticsPage key="estadistica" />)} />
          <Route path="produccion/enterprise" element={only(p.viewProduction, <EnterpriseImportPage />)} />
          <Route path="produccion/portafolio" element={only(p.viewStatistics, <PortafolioPage />)} />
          <Route path="produccion/plan-compras" element={only(p.viewStatistics, <PurchasePlanPage />)} />
          <Route path="produccion/cups" element={only(p.viewProduction, <EnterpriseCupsPage />)} />
          <Route path="conciliacion" element={only(p.viewProduction, <ReconciliationPage />)} />
          <Route path="periodos" element={only(p.periods, <PeriodsPage />)} />
          <Route path="costeo" element={only(p.viewFinance, <CostingPage />)} />
          <Route path="equipos" element={only(p.settings, <EquipmentPage />)} />
          <Route path="pedidos/sugerido" element={only(p.editOrders, <StatisticsPage key="pedido" orderMode />)} />
          <Route path="pedidos/aprobar" element={only(p.approveOrders, <PurchaseOrderApprovalPage />)} />
          <Route path="admin/usuarios" element={only(p.manageUsers, <UsersPage />)} />
          <Route path="admin/configuracion" element={only(p.settings, <SettingsPage />)} />
          <Route path="exams/register" element={only(p.registerExams, <ExamRegistrationPage />)} />
          <Route path="exams/history" element={only(p.viewExamHistory, <ExamHistoryPage />)} />
          <Route path="procedimientos" element={only(p.viewInventory, <ProcedureListPage />)} />
          <Route path="procedimientos/nuevo" element={only(p.editCosting, <ProcedureFormPage key="nuevo" />)} />
          <Route path="procedimientos/:id" element={only(p.viewInventory, <ProcedureDetailPage />)} />
          <Route path="procedimientos/:id/editar" element={only(p.editCosting, <ProcedureFormPage key="editar" />)} />
          <Route path="procedimientos/:id/receta" element={only(p.editRecipes, <RecipeEditorPage />)} />
          <Route path="costos-indirectos" element={only(p.viewOverhead, <OverheadCostsPage />)} />
          <Route path="contratos" element={only(p.viewContracts, <ContractListPage />)} />
          <Route path="contratos/nuevo" element={only(p.editContracts, <ContractFormPage key="nuevo" />)} />
          <Route path="contratos/:id" element={only(p.viewContracts, <ContractDetailPage />)} />
          <Route path="contratos/:id/editar" element={only(p.editContracts, <ContractFormPage key="editar" />)} />
          <Route path="suppliers" element={only(p.viewSuppliers, <SupplierListPage />)} />
          <Route path="suppliers/new" element={only(p.editSuppliers, <SupplierFormPage key="nuevo" />)} />
          <Route path="suppliers/:id" element={only(p.viewSuppliers, <SupplierDetailPage />)} />
          <Route path="suppliers/:id/edit" element={only(p.editSuppliers, <SupplierFormPage key="editar" />)} />
          <Route path="suppliers/:id/incidentes" element={only(p.viewSuppliers, <SupplierIncidentsPage />)} />
          <Route path="proveedores/:id/incidentes" element={<SupplierIncidentsRedirect />} />
          <Route path="orders" element={only(p.viewOrders, <PurchaseOrderListPage />)} />
          <Route path="orders/new" element={only(p.editOrders, <PurchaseOrderFormPage key="nuevo" />)} />
          <Route path="orders/:id" element={only(p.viewOrders, <PurchaseOrderDetailPage />)} />
          <Route path="orders/:id/edit" element={only(p.editOrders, <PurchaseOrderFormPage key="editar" />)} />
          <Route path="reportes" element={only((r) => p.supplyReports(r) || p.auditReports(r), <ReportsPage />)} />
          <Route path="admin/audit" element={only(p.viewAudit, <AuditLogPage />)} />
          <Route path="pedidos/seccion" element={only(p.viewSectionOrders, <SectionOrdersPage />)} />
          <Route path="pedidos/seccion/:id" element={only(p.viewSectionOrders, <SectionOrderDetailPage />)} />
          <Route path="pedidos-sedes" element={only(p.viewSiteOrders, <SiteOrderListPage />)} />
          <Route path="pedidos-sedes/nuevo" element={only(p.editSiteOrders, <SiteOrderFormPage />)} />
          <Route path="pedidos-sedes/:id" element={only(p.viewSiteOrders, <SiteOrderDetailPage />)} />
          <Route path="reactivovigilancia" element={only(p.viewVigilance, <VigilancePage />)} />
          <Route path="soporte" element={<SoportePage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
    </Routes>
  );
}
