import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  CalendarRange,
  CalendarClock,
  ClipboardCheck,
  Calculator,
  Landmark,
  Layers,
  Truck,
  FileSpreadsheet,
  Loader2,
  Package,
  PieChart,
  ScrollText,
  ShoppingCart,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import toast from 'react-hot-toast';

import clsx from 'clsx';

import { EpsPanel, MonthlyPanel, ProductionPanel, SupplyPanel } from '@/components/reports/ManagementReports';
import FormField from '@/components/ui/FormField';
import MonthPicker, { currentMonth, shiftMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useActiveContracts } from '@/hooks/useProcedures';
import { useProductOptions } from '@/hooks/useProducts';
import { blobErrorMessage } from '@/lib/errors';
import { todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { downloadReport } from '@/services/api';
import { labReportService } from '@/services/labApi';
import { Link } from 'react-router-dom';
import type { ReportKey } from '@/services/api';

type Params = Record<string, string | number | undefined>;

const MANAGEMENT_TABS = [
  { key: 'production', label: 'Producción', icon: BarChart3, Panel: ProductionPanel },
  { key: 'eps', label: 'Rentabilidad por EPS', icon: TrendingUp, Panel: EpsPanel },
  { key: 'monthly', label: 'Comparativo mensual', icon: CalendarRange, Panel: MonthlyPanel },
  { key: 'supply', label: 'Consumo de insumos', icon: Package, Panel: SupplyPanel },
] as const;

/** Reportes gerenciales en pantalla, cada uno exportable a Excel. */
function ManagementReports({ onlySupply = false }: { onlySupply?: boolean }) {
  // Compras solo ve el consumo de insumos (sin rentabilidad)
  const tabs = onlySupply ? MANAGEMENT_TABS.filter((t) => t.key === 'supply') : MANAGEMENT_TABS;
  const [tab, setTab] = useState<(typeof MANAGEMENT_TABS)[number]['key']>(tabs[0].key);
  const { Panel } = tabs.find((t) => t.key === tab)!;
  return (
    <section className="mb-10">
      <h2 className="mb-1 text-lg font-semibold text-slate-900">Reportes gerenciales</h2>
      <p className="mb-4 text-sm text-slate-500">Datos reales de los exámenes registrados: costo y tarifa guardados al registrar cada uno.</p>
      <div role="tablist" aria-label="Reportes gerenciales" className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={clsx(
              '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium',
              tab === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-500 hover:text-slate-800',
            )}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        <Panel />
      </div>
    </section>
  );
}

function firstOfMonth(): string {
  return `${todayBogota().slice(0, 8)}01`;
}

interface ReportCardProps {
  /** Reporte clásico de /reports/{report}; o `onDownload` para los demás */
  report?: ReportKey;
  onDownload?: () => Promise<string>;
  /** Enlace a la vista en pantalla */
  screen?: { to: string; label: string };
  title: string;
  description: string;
  icon: LucideIcon;
  /** Filtros del reporte; devuelve los parámetros o un mensaje de error */
  children?: ReactNode;
  params?: Params;
  error?: string;
}

function ReportCard({ report, onDownload, screen, title, description, icon: Icon, children, params = {}, error }: ReportCardProps) {
  const [loading, setLoading] = useState(false);

  const handleClick = async () => {
    if (error) {
      toast.error(error);
      return;
    }
    setLoading(true);
    try {
      const filename = onDownload ? await onDownload() : await downloadReport(report!, params);
      toast.success(`Descargado: ${filename}`);
    } catch (err) {
      toast.error(await blobErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card flex flex-col p-5">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-primary-50 p-2.5 text-primary-600">
          <Icon className="h-5 w-5" aria-hidden />
        </div>
        <div>
          <h2 className="font-semibold text-slate-900">{title}</h2>
          <p className="mt-0.5 text-sm text-slate-500">{description}</p>
        </div>
      </div>
      {children && <div className="mt-4 grid gap-3 sm:grid-cols-2">{children}</div>}
      <div className="mt-auto flex gap-2 pt-4">
        {screen && (
          <Link to={screen.to} className="btn-secondary flex-1">
            {screen.label}
          </Link>
        )}
        <button type="button" className="btn-primary flex-1" onClick={handleClick} disabled={loading} aria-busy={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileSpreadsheet className="h-4 w-4" aria-hidden />}
          {loading ? 'Generando…' : 'Generar Excel'}
        </button>
      </div>
    </section>
  );
}

function useRange() {
  const [desde, setDesde] = useState(firstOfMonth());
  const [hasta, setHasta] = useState(todayBogota());
  const error = !desde || !hasta ? 'Indica las dos fechas' : hasta < desde ? 'La fecha final es anterior a la inicial' : undefined;
  const fields = (
    <>
      <FormField label="Desde" type="date" value={desde} onChange={setDesde} />
      <FormField label="Hasta" type="date" value={hasta} onChange={setHasta} error={hasta && desde && hasta < desde ? 'Anterior a "desde"' : undefined} />
    </>
  );
  return { params: { start_date: desde, end_date: hasta }, error, fields };
}

export default function ReportsPage() {
  const { user } = useAuth();
  const operational = permissions.operationalReports(user?.role);
  const audit = permissions.auditReports(user?.role);
  // Compras: reportes de abastecimiento (inventario, movimientos, vencimientos, pedidos, consumo)
  const supply = permissions.supplyReports(user?.role);

  const movements = useRange();
  const profitability = useRange();
  const costs = useRange();
  const traceability = useRange();
  const auditLog = useRange();
  const [productId, setProductId] = useState('');
  const [contractId, setContractId] = useState('');
  const [days, setDays] = useState('30');
  const [fpiMonth, setFpiMonth] = useState(shiftMonth(currentMonth(), -1));
  const [consMonth, setConsMonth] = useState(shiftMonth(currentMonth(), -1));
  const [crossFlowMonth, setCrossFlowMonth] = useState(shiftMonth(currentMonth(), -1));
  const [trailQ, setTrailQ] = useState('');
  const trail = useRange();
  const viewAudit = permissions.viewAudit(user?.role);
  const { data: products = [] } = useProductOptions();
  const { data: contracts = [] } = useActiveContracts();

  if (!supply && !audit) {
    return <div className="py-20 text-center text-slate-600">Tu rol no tiene acceso a los reportes.</div>;
  }

  return (
    <>
      <PageHeader
        title="Reportes"
        description="Análisis en pantalla y archivos de Excel listos para presentar a gerencia o entregar en auditorías. Montos en pesos y fechas DD/MM/AAAA."
      />

      {supply && <ManagementReports onlySupply={!operational} />}

      {supply && (
        <>
          <h2 className="mb-4 text-lg font-semibold text-slate-900">Descargas en Excel</h2>
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          <ReportCard
            report="inventory"
            title="Inventario valorizado"
            description="Stock actual de cada producto, costo promedio y valor total, agrupado por sección. Corte a hoy."
            icon={Wallet}
          />
          <ReportCard
            report="movements"
            title="Movimientos de inventario"
            description="Kardex completo: entradas, salidas y ajustes con lote, usuario y documento."
            icon={ArrowLeftRight}
            params={{ ...movements.params, product_id: productId || undefined }}
            error={movements.error}
          >
            {movements.fields}
            <SelectField
              label="Producto (opcional)"
              className="sm:col-span-2"
              value={productId}
              onChange={setProductId}
              placeholder="Todos los productos"
              options={products.map((p) => ({ value: p.id, label: p.name }))}
            />
          </ReportCard>
          {operational && (
          <ReportCard
            report="profitability"
            title="Rentabilidad por contrato"
            description="Por EPS y procedimiento: exámenes, ingreso, costo real, margen y % de rentabilidad."
            icon={TrendingUp}
            params={{ ...profitability.params, contract_id: contractId || undefined }}
            error={profitability.error}
          >
            {profitability.fields}
            <SelectField
              label="Contrato (opcional)"
              className="sm:col-span-2"
              value={contractId}
              onChange={setContractId}
              placeholder="Todos los contratos"
              options={contracts.map((c) => ({ value: c.id, label: c.entity_name }))}
            />
          </ReportCard>
          )}
          <ReportCard
            report="expiring"
            title="Lotes por vencer"
            description="Lotes con existencias que vencen pronto (y los ya vencidos), con su valor en riesgo."
            icon={CalendarClock}
            params={{ days }}
          >
            <SelectField
              label="Vencen en los próximos"
              className="sm:col-span-2"
              value={days}
              onChange={setDays}
              options={[
                { value: '30', label: '30 días' },
                { value: '60', label: '60 días' },
                { value: '90', label: '90 días' },
              ]}
            />
          </ReportCard>
          {operational && (
          <ReportCard
            report="costs"
            title="Costos por procedimiento"
            description="Insumos directos, mano de obra e indirectos de los exámenes realizados, con su peso en el total."
            icon={PieChart}
            params={costs.params}
            error={costs.error}
          >
            {costs.fields}
          </ReportCard>
          )}
          <ReportCard
            report="purchase-suggestions"
            title="Sugerencia de pedidos"
            description="Productos bajo el stock mínimo con la cantidad a pedir, agrupados por proveedor, con el último precio de compra."
            icon={ShoppingCart}
          />
          {operational && (
            <ReportCard
              title="Informe FPI para contabilidad"
              description="Inventario inicial, compras (con IVA por proveedor), consumo, pérdidas e inventario final del mes."
              icon={Landmark}
              onDownload={() => labReportService.fpiExcel(...splitMonth(fpiMonth))}
            >
              <MonthPicker value={fpiMonth} onChange={setFpiMonth} max={currentMonth()} />
            </ReportCard>
          )}
          {operational && (
            <ReportCard
              title="Costo por prueba"
              description="Costo de cada examen según su receta (insumos + mano de obra + indirectos) frente a la tarifa promedio."
              icon={Calculator}
              screen={{ to: '/costeo', label: 'Ver en pantalla' }}
              onDownload={() => labReportService.costPerTestExcel()}
            />
          )}
          <ReportCard
            title="Consumo por sección"
            description="Valor consumido y perdido por sección en el mes, con el detalle por producto."
            icon={Layers}
            onDownload={() => labReportService.consumptionExcel(...splitMonth(consMonth))}
          >
            <MonthPicker value={consMonth} onChange={setConsMonth} max={currentMonth()} />
          </ReportCard>
          <ReportCard
            title="Valorización por proveedor"
            description="Valor del inventario actual agrupado por proveedor del lote, con el valor en riesgo por vencimiento."
            icon={Truck}
            onDownload={() => labReportService.valuationExcel()}
          />
          <ReportCard
            title="Conciliación cruzada (exámenes vs. bodega)"
            description="Compara cuánto consumieron los exámenes (FEFO) con cuánto entregó Jair vía solicitudes en el mes. Detecta dobles descuentos."
            icon={ArrowLeftRight}
            onDownload={() => labReportService.crossFlowExcel(...splitMonth(crossFlowMonth))}
          >
            <MonthPicker value={crossFlowMonth} onChange={setCrossFlowMonth} max={currentMonth()} />
          </ReportCard>
        </div>
        </>
      )}

      {audit && (
        <>
          <h2 className="mb-1 mt-10 text-lg font-semibold text-slate-900">Auditorías de habilitación</h2>
          <p className="mb-4 text-sm text-slate-500">Trazabilidad exigida por la Resolución 3100 de 2019.</p>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            <ReportCard
              report="exam-traceability"
              title="Trazabilidad de exámenes"
              description="Cada examen con fecha y hora, paciente (código), operario y costos; y el lote exacto de cada insumo usado."
              icon={ClipboardCheck}
              params={traceability.params}
              error={traceability.error}
            >
              {traceability.fields}
            </ReportCard>
            {viewAudit && (
            <ReportCard
              title="Trazabilidad de auditoría (búsqueda)"
              description="Acciones del sistema filtradas por texto (producto, lote, pedido, usuario…) y fechas."
              icon={ScrollText}
              error={trail.error}
              onDownload={() => labReportService.auditTrail({ ...trail.params, q: trailQ.trim() || undefined })}
            >
              {trail.fields}
              <FormField label="Texto a buscar (opcional)" className="sm:col-span-2" value={trailQ} onChange={setTrailQ} />
            </ReportCard>
            )}
            {viewAudit && (
            <ReportCard
              report="audit-log"
              title="Log de auditoría"
              description="Todas las acciones del sistema: quién, qué, cuándo, desde qué IP y qué cambió."
              icon={ScrollText}
              params={auditLog.params}
              error={auditLog.error}
            >
              {auditLog.fields}
            </ReportCard>
            )}
          </div>
        </>
      )}
    </>
  );
}
