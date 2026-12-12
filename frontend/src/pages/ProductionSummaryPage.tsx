import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, Banknote, FileSpreadsheet, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import KPICard from '@/components/ui/KPICard';
import MonthPicker, { currentMonth, shiftMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/hooks/useAuth';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { formatCOP, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { downloadFile } from '@/services/api';
import { productionService } from '@/services/labApi';
import type { ProductionSource, ProductionSummary } from '@/types';

type ProcRow = ProductionSummary['by_procedure'][number];
type GroupRow = { name: string; tests: number; value: number };

export function SourceBadge({ source }: { source: ProductionSource }) {
  if (source === 'importada') return <Badge tone="info">Importada</Badge>;
  if (source === 'registrada') return <Badge tone="neutral">Registrada en RehabLab</Badge>;
  return <Badge tone="warning">Sin datos</Badge>;
}

/** Tendencia de pruebas por mes: barras horizontales con el valor escrito (una sola serie). */
function Trend() {
  const trend = useQuery({ queryKey: ['production', 'trend'], queryFn: async () => (await productionService.trend(6)).data });
  const max = Math.max(1, ...(trend.data ?? []).map((t) => t.tests));
  return (
    <div className="card p-4">
      <h2 className="mb-3 font-semibold text-slate-900">Pruebas por mes (últimos 6)</h2>
      {trend.isLoading && <p className="text-sm text-slate-500">Cargando…</p>}
      <ul className="space-y-2">
        {(trend.data ?? []).map((t) => (
          <li key={t.period} className="grid grid-cols-[7rem_1fr_5rem] items-center gap-3 text-sm" title={`${t.label}: ${formatNumber(t.tests)} pruebas`}>
            <span className="text-slate-600">{t.label}</span>
            <span className="h-3 rounded-r bg-slate-100">
              <span className="block h-3 rounded-r bg-primary-600" style={{ width: `${(t.tests / max) * 100}%` }} />
            </span>
            <span className="text-right tabular-nums text-slate-900">{formatNumber(t.tests)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-500">Si el mes tiene producción importada se usa esa; si no, los exámenes registrados en RehabLab.</p>
    </div>
  );
}

export default function ProductionSummaryPage() {
  const { user } = useAuth();
  const money = permissions.viewFinance(user?.role);
  const [month, setMonth] = useState(shiftMonth(currentMonth(), -1));
  const [year, m] = splitMonth(month);
  const summary = useQuery({
    queryKey: ['production', 'summary', month],
    queryFn: async () => (await productionService.summary(year, m)).data,
  });
  const s = summary.data;

  const groupColumns = (header: string): Column<GroupRow>[] => [
    { key: 'name', header, sortValue: (r) => r.name, render: (r) => r.name },
    { key: 'tests', header: 'Pruebas', align: 'right', sortValue: (r) => r.tests, render: (r) => <span className="tabular-nums">{formatNumber(r.tests)}</span> },
    ...(money
      ? [{ key: 'value', header: 'Valor', align: 'right' as const, sortValue: (r: GroupRow) => r.value, render: (r: GroupRow) => <span className="tabular-nums">{formatCOP(r.value)}</span> }]
      : []),
  ];

  const procColumns: Column<ProcRow>[] = [
    { key: 'cups', header: 'CUPS', sortValue: (r) => r.cups_code, render: (r) => <span className="font-mono text-xs">{r.cups_code}</span> },
    {
      key: 'name',
      header: 'Procedimiento',
      sortValue: (r) => r.name,
      render: (r) => (
        <span>
          {r.name} {!r.validated && <Badge tone="warning">Pendiente de validar</Badge>}
        </span>
      ),
    },
    { key: 'tests', header: 'Pruebas', align: 'right', sortValue: (r) => r.tests, render: (r) => <span className="tabular-nums">{formatNumber(r.tests)}</span> },
    ...(money
      ? [{ key: 'value', header: 'Valor', align: 'right' as const, sortValue: (r: ProcRow) => r.value, render: (r: ProcRow) => <span className="tabular-nums">{formatCOP(r.value)}</span> }]
      : []),
  ];

  const [exporting, setExporting] = useState(false);
  const handleExport = async () => {
    setExporting(true);
    try {
      toast.success(`Descargado: ${await downloadFile(`/production/summary/${year}/${m}/export`, {}, `produccion_${month}.xlsx`)}`);
    } catch (err) {
      toast.error(await blobErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Resumen de producción"
        description="Pruebas realizadas por sección, contrato y procedimiento."
        actions={
          s && s.total_tests > 0 && (
            <button type="button" className="btn-secondary" onClick={handleExport} disabled={exporting} aria-busy={exporting}>
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileSpreadsheet className="h-4 w-4" aria-hidden />}
              Exportar a Excel
            </button>
          )
        }
      />
      <div className="flex flex-wrap items-end gap-4">
        <MonthPicker value={month} onChange={setMonth} max={currentMonth()} />
        {s && <SourceBadge source={s.source} />}
      </div>
      {summary.isError && <p className="text-sm text-danger-700">{getErrorMessage(summary.error)}</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <KPICard label="Pruebas del mes" value={formatNumber(s?.total_tests ?? 0)} icon={Activity} loading={summary.isLoading} />
        {money && <KPICard label="Valor facturado" value={formatCOP(s?.billed_value ?? 0)} icon={Banknote} loading={summary.isLoading} />}
        <KPICard
          label="Pendientes de validar"
          value={formatNumber(s?.unvalidated_tests ?? 0)}
          icon={AlertTriangle}
          tone={s?.unvalidated_tests ? 'warning' : 'default'}
          detail="CUPS que no están en Procedimientos"
          loading={summary.isLoading}
        />
      </div>
      {s?.note && <p className="text-sm text-slate-500">{s.note}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-4">
          <h2 className="mb-3 font-semibold text-slate-900">Por sección</h2>
          <DataTable
            data={s?.by_section.map((r) => ({ name: r.section, tests: r.tests, value: r.value }))}
            columns={groupColumns('Sección')}
            rowKey={(r) => r.name}
            loading={summary.isLoading}
            emptyMessage="Sin producción"
          />
        </div>
        <div className="card p-4">
          <h2 className="mb-3 font-semibold text-slate-900">Por contrato / EPS</h2>
          <DataTable
            data={s?.by_contract.map((r) => ({ name: r.contract, tests: r.tests, value: r.value }))}
            columns={groupColumns('Contrato')}
            rowKey={(r) => r.name}
            loading={summary.isLoading}
            emptyMessage="Sin producción"
          />
        </div>
      </div>

      <div className="card p-4">
        <h2 className="mb-3 font-semibold text-slate-900">Por procedimiento</h2>
        <DataTable
          data={s?.by_procedure}
          columns={procColumns}
          rowKey={(r) => r.cups_code}
          loading={summary.isLoading}
          emptyMessage="Sin producción"
          searchText={(r) => `${r.cups_code} ${r.name}`}
        />
      </div>

      <Trend />
    </div>
  );
}
