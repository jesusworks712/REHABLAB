import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useSections } from '@/hooks/useProducts';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { formatCOP } from '@/lib/format';
import { labReportService } from '@/services/labApi';
import type { CostPerTestRow } from '@/types';

const STATUS: Record<CostPerTestRow['status'], { label: string; tone: BadgeTone }> = {
  rentable: { label: 'Rentable', tone: 'success' },
  perdida: { label: 'Pérdida', tone: 'danger' },
  sin_receta: { label: 'Sin receta', tone: 'warning' },
  sin_tarifa: { label: 'Sin tarifa', tone: 'neutral' },
};

const money = (v: number | null) => (v == null ? <span className="text-slate-400">—</span> : <span className="tabular-nums">{formatCOP(v)}</span>);

/** Costo por prueba: insumos (receta) + mano de obra + indirectos, contra la tarifa promedio. */
export default function CostingPage() {
  const navigate = useNavigate();
  const [section, setSection] = useState('');
  const [status, setStatus] = useState('');
  const [downloading, setDownloading] = useState(false);
  const { data: sections = [] } = useSections();
  const report = useQuery({
    queryKey: ['reports', 'cost-per-test', section],
    queryFn: async () => (await labReportService.costPerTest(section ? Number(section) : undefined)).data,
  });

  const download = async () => {
    setDownloading(true);
    try {
      await labReportService.costPerTestExcel(section ? Number(section) : undefined);
    } catch (e) {
      toast.error(await blobErrorMessage(e));
    } finally {
      setDownloading(false);
    }
  };

  const columns: Column<CostPerTestRow>[] = [
    { key: 'cups', header: 'CUPS', sortValue: (r) => r.cups_code, render: (r) => <span className="font-mono text-xs">{r.cups_code}</span> },
    {
      key: 'name',
      header: 'Procedimiento',
      sortValue: (r) => r.name,
      render: (r) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{r.name}</p>
          <p className="text-xs text-slate-500">
            {r.section} · {r.supplies} insumos
          </p>
        </div>
      ),
    },
    { key: 'direct', header: 'Insumos', align: 'right', sortValue: (r) => r.direct_cost, render: (r) => money(r.direct_cost) },
    { key: 'labor', header: 'Mano de obra', align: 'right', hideOnMobile: true, sortValue: (r) => r.labor_cost, render: (r) => money(r.labor_cost) },
    { key: 'overhead', header: 'Indirectos', align: 'right', hideOnMobile: true, sortValue: (r) => r.overhead_cost, render: (r) => money(r.overhead_cost) },
    { key: 'total', header: 'Costo total', align: 'right', sortValue: (r) => r.total_cost, render: (r) => <strong>{money(r.total_cost)}</strong> },
    { key: 'rate', header: 'Tarifa prom.', align: 'right', sortValue: (r) => r.avg_rate, render: (r) => money(r.avg_rate) },
    {
      key: 'margin',
      header: 'Margen',
      align: 'right',
      sortValue: (r) => r.margin_pct,
      render: (r) =>
        r.margin == null ? (
          <span className="text-slate-400">—</span>
        ) : (
          <span className={r.margin < 0 ? 'tabular-nums text-danger-700' : 'tabular-nums'}>
            {formatCOP(r.margin)}
            <span className="block text-xs text-slate-500">{r.margin_pct?.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %</span>
          </span>
        ),
    },
    { key: 'status', header: 'Estado', sortValue: (r) => r.status, render: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
  ];

  const sum = report.data?.summary;
  const rows = (report.data?.rows ?? []).filter((r) => !status || r.status === status);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Costo por prueba"
        description="Costo estimado de cada examen según su receta (insumos al costo promedio + mano de obra + indirectos) frente a la tarifa promedio de los contratos vigentes."
        actions={
          <button type="button" className="btn-secondary" onClick={download} disabled={downloading}>
            <Download className="h-4 w-4" aria-hidden /> Excel
          </button>
        }
      />
      {sum && (
        <div className="flex flex-wrap gap-2 text-sm">
          <Badge tone="neutral">{sum.procedures} procedimientos</Badge>
          <Badge tone="success">{sum.profitable} rentables</Badge>
          <Badge tone="danger">{sum.losing} con pérdida</Badge>
          <Badge tone="warning">{sum.without_recipe} sin receta</Badge>
          <Badge tone="neutral">{sum.without_rate} sin tarifa</Badge>
        </div>
      )}
      {report.data?.note && <p className="text-sm text-slate-500">{report.data.note}</p>}
      {report.isError && <p className="text-sm text-danger-700">{getErrorMessage(report.error)}</p>}
      <div>
        <DataTable
          data={rows}
          columns={columns}
          rowKey={(r) => r.procedure_id}
          loading={report.isLoading}
          emptyMessage="Sin procedimientos"
          searchText={(r) => `${r.cups_code} ${r.name} ${r.section}`}
          onRowClick={(r) => navigate(`/procedimientos/${r.procedure_id}`)}
          toolbar={
            <div className="flex flex-wrap gap-2">
              <SelectField value={section} onChange={setSection} placeholder="Todas las secciones" aria-label="Sección" options={sections.map((s) => ({ value: s.id, label: s.name }))} />
              <SelectField
                value={status}
                onChange={setStatus}
                placeholder="Todos los estados"
                aria-label="Estado"
                options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))}
              />
            </div>
          }
        />
      </div>
    </div>
  );
}
