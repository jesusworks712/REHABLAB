import { useMemo, useState } from 'react';
import { FileSpreadsheet, Loader2, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import clsx from 'clsx';

import ExamDetailModal from '@/components/costing/ExamDetailModal';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useExamHistory } from '@/hooks/useProcedureLogs';
import { useActiveContracts, useProcedures } from '@/hooks/useProcedures';
import { blobErrorMessage } from '@/lib/errors';
import { formatCOP, formatDateTime, formatNumber, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { downloadReport } from '@/services/api';
import type { ExamLog } from '@/types';

const PER_PAGE = 25;

function daysAgo(days: number): string {
  const [y, m, d] = todayBogota().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}

export default function ExamHistoryPage() {
  const { user } = useAuth();
  const canView = permissions.viewExamHistory(user?.role);
  const showFinance = permissions.viewFinance(user?.role);
  const onlyOwn = user?.role === 'auxiliar';

  const [desde, setDesde] = useState(() => daysAgo(29));
  const [hasta, setHasta] = useState(todayBogota);
  const [procedureId, setProcedureId] = useState('');
  const [contractId, setContractId] = useState('');
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  const rangeError = desde && hasta && hasta < desde ? 'Anterior a "desde"' : undefined;
  const filters = useMemo(
    () => ({
      fecha_inicio: desde || undefined,
      fecha_fin: hasta || undefined,
      procedure_id: procedureId ? Number(procedureId) : undefined,
      contract_id: contractId ? Number(contractId) : undefined,
    }),
    [desde, hasta, procedureId, contractId],
  );
  const history = useExamHistory({ ...filters, page, per_page: PER_PAGE });
  const { data: procedurePage } = useProcedures({ per_page: 200 });
  const { data: contracts = [] } = useActiveContracts();

  const setFilter = (setter: (v: string) => void) => (v: string) => {
    setter(v);
    setPage(1);
  };

  const handleExport = async () => {
    if (rangeError) return;
    setExporting(true);
    try {
      const filename = await downloadReport('exam-history', {
        start_date: filters.fecha_inicio,
        end_date: filters.fecha_fin,
        procedure_id: filters.procedure_id,
        contract_id: filters.contract_id,
      });
      toast.success(`Descargado: ${filename}`);
    } catch (err) {
      toast.error(await blobErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const columns: Column<ExamLog>[] = [
    {
      key: 'date',
      header: 'Fecha',
      sortValue: (e) => e.performed_at,
      render: (e) => <span className="whitespace-nowrap">{formatDateTime(e.performed_at)}</span>,
    },
    {
      key: 'procedure',
      header: 'Procedimiento',
      sortValue: (e) => e.procedure_name,
      render: (e) => (
        <div className="min-w-[12rem]">
          <span className="mr-2 font-mono text-xs text-slate-500">{e.cups_code}</span>
          <span className="font-medium text-slate-900">{e.procedure_name}</span>
        </div>
      ),
    },
    { key: 'contract', header: 'EPS / contrato', sortValue: (e) => e.entity_name, render: (e) => e.entity_name ?? 'Particular' },
    { key: 'qty', header: 'Cantidad', align: 'right', hideOnMobile: true, render: () => '1' },
    {
      key: 'cost',
      header: 'Costo real',
      align: 'right',
      sortValue: (e) => e.total_cost,
      render: (e) => <span className="tabular-nums">{formatCOP(e.total_cost)}</span>,
    },
    ...(showFinance
      ? ([
          {
            key: 'rate',
            header: 'Tarifa',
            align: 'right',
            sortValue: (e) => e.agreed_rate,
            render: (e) => <span className="tabular-nums">{e.agreed_rate != null ? formatCOP(e.agreed_rate) : 'Sin tarifa'}</span>,
          },
          {
            key: 'margin',
            header: 'Margen',
            align: 'right',
            sortValue: (e) => e.margin,
            render: (e) =>
              e.margin == null ? (
                '—'
              ) : (
                <span className={clsx('whitespace-nowrap tabular-nums', e.margin < 0 ? 'font-medium text-danger-700' : 'text-slate-800')}>
                  {formatCOP(e.margin)}
                  <span className="ml-1 text-xs text-slate-500">({formatNumber(e.margin_percentage)}%)</span>
                </span>
              ),
          },
        ] satisfies Column<ExamLog>[])
      : []),
    { key: 'user', header: 'Usuario', hideOnMobile: true, sortValue: (e) => e.performed_by, render: (e) => e.performed_by ?? '—' },
  ];

  if (!canView) {
    return <div className="py-20 text-center text-slate-600">Tu rol no tiene acceso al historial de exámenes.</div>;
  }

  return (
    <>
      <PageHeader
        title="Historial de exámenes"
        description={
          onlyOwn
            ? 'Exámenes que registraste. Haz clic en uno para ver qué lote se usó de cada insumo.'
            : 'Exámenes realizados con su costo real. Haz clic en uno para ver qué lote se usó de cada insumo.'
        }
        actions={
          <>
            <button type="button" className="btn-secondary" onClick={handleExport} disabled={exporting || !!rangeError} aria-busy={exporting}>
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileSpreadsheet className="h-4 w-4" aria-hidden />}
              Exportar a Excel
            </button>
            {permissions.registerExams(user?.role) && (
              <Link to="/exams/register" className="btn-primary">
                <Plus className="h-4 w-4" aria-hidden />
                Registrar examen
              </Link>
            )}
          </>
        }
      />

      <DataTable
        data={history.data?.data}
        columns={columns}
        rowKey={(e) => e.id}
        loading={history.isFetching}
        onRowClick={(e) => setDetailId(e.id)}
        emptyMessage={history.isError ? 'No se pudo cargar el historial' : 'No hay exámenes registrados con estos filtros'}
        pagination={{
          page,
          pages: history.data?.pages ?? 1,
          total: history.data?.total ?? 0,
          onPageChange: setPage,
        }}
        toolbar={
          <div className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <FormField label="Desde" type="date" value={desde} onChange={setFilter(setDesde)} />
            <FormField label="Hasta" type="date" value={hasta} onChange={setFilter(setHasta)} error={rangeError} />
            <SelectField
              label="Procedimiento"
              value={procedureId}
              onChange={setFilter(setProcedureId)}
              placeholder="Todos"
              options={(procedurePage?.data ?? []).map((p) => ({ value: p.id, label: `${p.cups_code} · ${p.name}` }))}
            />
            <SelectField
              label="Contrato / EPS"
              value={contractId}
              onChange={setFilter(setContractId)}
              placeholder="Todos"
              options={contracts.map((c) => ({ value: c.id, label: c.entity_name }))}
            />
          </div>
        }
      />

      <ExamDetailModal examId={detailId} onClose={() => setDetailId(null)} source="logs" />
    </>
  );
}
