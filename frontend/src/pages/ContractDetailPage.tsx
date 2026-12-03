import { useState } from 'react';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import { AlertTriangle, ArrowLeft, Loader2, Mail, Pencil, Phone, Plus, Trash2, User } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useParams } from 'react-router-dom';

import ChartFrame from '@/components/charts/ChartFrame';
import MonthlyTrendChart, { MonthlyTrendTable } from '@/components/charts/MonthlyTrendChart';
import RateModal from '@/components/contracts/RateModal';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useContract, useContractExams, useContractProfitability, useContractTrend, useRemoveRate } from '@/hooks/useContracts';
import { ContractStatusBadge } from '@/lib/contracts';
import { getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDate, formatDateTime, formatNumber, todayBogota } from '@/lib/format';
import { MarginBadge } from '@/lib/margins';
import { permissions } from '@/lib/permissions';
import type { ContractDetail, ContractRate, ExamLog } from '@/types';

type Tab = 'tarifas' | 'rentabilidad' | 'tendencia';

function RatesTab({ contract, canEdit, finance }: { contract: ContractDetail; canEdit: boolean; finance: boolean }) {
  const [editing, setEditing] = useState<ContractRate | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ContractRate | null>(null);
  const remove = useRemoveRate();
  const editable = canEdit && (contract.status === 'activo' || contract.status === 'suspendido');

  const columns: Column<ContractRate>[] = [
    { key: 'cups', header: 'Código CUPS', sortValue: (r) => r.cups_code, render: (r) => <span className="font-mono text-xs">{r.cups_code}</span> },
    {
      key: 'proc',
      header: 'Procedimiento',
      sortValue: (r) => r.procedure_name,
      render: (r) => (
        <Link to={`/procedimientos/${r.procedure_id}`} className="font-medium text-slate-900 hover:text-primary-700 hover:underline">
          {r.procedure_name}
        </Link>
      ),
    },
    { key: 'rate', header: 'Tarifa pactada', align: 'right', sortValue: (r) => r.agreed_rate, render: (r) => <span className="tabular-nums">{formatCOP(r.agreed_rate)}</span> },
    ...(finance
      ? [
          {
            key: 'cost',
            header: 'Costo actual',
            align: 'right' as const,
            render: (r: ContractRate) => <span className="tabular-nums text-slate-600">{r.current_cost > 0 ? formatCOP(r.current_cost) : '—'}</span>,
          },
          {
            key: 'margin',
            header: 'Margen',
            align: 'right' as const,
            sortValue: (r: ContractRate) => r.margin,
            render: (r: ContractRate) => <span className={clsx('tabular-nums', r.margin < 0 && 'text-danger-700')}>{formatCOP(r.margin)}</span>,
          },
          {
            key: 'light',
            header: 'Semáforo',
            sortValue: (r: ContractRate) => r.margin_percentage,
            render: (r: ContractRate) => (r.current_cost > 0 ? <MarginBadge pct={r.margin_percentage} /> : <span className="text-xs text-slate-400">Sin costo</span>),
          },
        ]
      : []),
    ...(editable
      ? [
          {
            key: 'actions',
            header: '',
            align: 'right' as const,
            render: (r: ContractRate) => (
              <div className="flex justify-end gap-1">
                <button type="button" className="btn-ghost" onClick={() => setEditing(r)} title="Editar tarifa">
                  <Pencil className="h-4 w-4" aria-hidden />
                  <span className="sr-only">Editar tarifa de {r.procedure_name}</span>
                </button>
                <button type="button" className="btn-ghost hover:text-danger-700" onClick={() => setRemoving(r)} title="Eliminar tarifa">
                  <Trash2 className="h-4 w-4" aria-hidden />
                  <span className="sr-only">Eliminar tarifa de {r.procedure_name}</span>
                </button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const handleRemove = async () => {
    if (!removing) return;
    try {
      await remove.mutateAsync(removing.id);
      toast.success('Tarifa eliminada');
      setRemoving(null);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo eliminar la tarifa'));
    }
  };

  return (
    <>
      <DataTable
        data={contract.rates}
        columns={columns}
        rowKey={(r) => r.id}
        emptyMessage="Este contrato aún no tiene tarifas pactadas."
        searchText={(r) => `${r.cups_code} ${r.procedure_name}`}
        searchPlaceholder="Buscar procedimiento…"
        pageSize={20}
        toolbar={
          <div className="flex flex-1 flex-wrap items-center justify-end gap-3">
            {finance && <p className="text-xs text-slate-500">Costo = estimado actual del procedimiento · Semáforo: verde &gt;20 %, amarillo 0–20 %, rojo pérdida</p>}
            {editable && (
              <button type="button" className="btn-primary" onClick={() => setAdding(true)}>
                <Plus className="h-4 w-4" aria-hidden /> Agregar tarifa
              </button>
            )}
          </div>
        }
      />
      <RateModal
        open={adding || editing != null}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
        contractId={contract.id}
        rate={editing}
        existingProcedureIds={contract.rates.map((r) => r.procedure_id)}
      />
      <Modal
        open={removing != null}
        onClose={() => setRemoving(null)}
        busy={remove.isPending}
        size="sm"
        title="¿Eliminar esta tarifa?"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRemoving(null)} disabled={remove.isPending}>
              Cancelar
            </button>
            <button type="button" className="btn-danger" onClick={handleRemove} disabled={remove.isPending}>
              {remove.isPending ? 'Eliminando…' : 'Sí, eliminar'}
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          Los próximos exámenes de <strong>{removing?.procedure_name}</strong> con este contrato quedarán sin tarifa (sin ingreso ni margen). Los ya registrados conservan la tarifa cobrada.
        </p>
      </Modal>
    </>
  );
}

function ProfitabilityTab({ contractId }: { contractId: number }) {
  const today = todayBogota();
  const [desde, setDesde] = useState(`${today.slice(0, 8)}01`);
  const [hasta, setHasta] = useState(today);
  const [page, setPage] = useState(1);
  const invalid = !!(desde && hasta && hasta < desde);
  const range = { fecha_inicio: desde || undefined, fecha_fin: hasta || undefined };
  const summary = useContractProfitability(contractId, range, !invalid);
  const exams = useContractExams(contractId, range, page, !invalid);
  const t = summary.data?.totals;

  const columns: Column<ExamLog>[] = [
    { key: 'date', header: 'Fecha', render: (e) => <span className="whitespace-nowrap">{formatDateTime(e.performed_at)}</span> },
    {
      key: 'proc',
      header: 'Procedimiento',
      render: (e) => (
        <span>
          <span className="mr-1 font-mono text-xs text-slate-500">{e.cups_code}</span>
          {e.procedure_name}
        </span>
      ),
    },
    { key: 'cost', header: 'Costo', align: 'right', render: (e) => <span className="tabular-nums">{formatCOP(e.total_cost)}</span> },
    { key: 'rate', header: 'Tarifa', align: 'right', render: (e) => <span className="tabular-nums">{e.agreed_rate != null ? formatCOP(e.agreed_rate) : 'Sin tarifa'}</span> },
    {
      key: 'margin',
      header: 'Margen',
      align: 'right',
      render: (e) => (e.margin == null ? '—' : <span className={clsx('tabular-nums', e.margin < 0 ? 'text-danger-700' : 'text-success-700')}>{formatCOP(e.margin)}</span>),
    },
  ];

  return (
    <div className="space-y-4">
      <DataTable
        data={exams.data?.data}
        columns={columns}
        rowKey={(e) => e.id}
        loading={exams.isFetching}
        emptyMessage={invalid ? 'La fecha "hasta" es anterior a "desde"' : 'No hay exámenes de este contrato en el periodo'}
        pagination={{ page, pages: exams.data?.pages ?? 1, total: exams.data?.total ?? 0, onPageChange: setPage }}
        toolbar={
          <div className="flex flex-wrap items-end gap-3">
            <FormField label="Desde" type="date" value={desde} onChange={(v) => { setDesde(v); setPage(1); }} />
            <FormField label="Hasta" type="date" value={hasta} onChange={(v) => { setHasta(v); setPage(1); }} error={invalid ? 'Anterior a "desde"' : undefined} />
          </div>
        }
      />
      {t && !invalid && (
        <dl className="grid gap-4 rounded-xl bg-slate-100 p-5 sm:grid-cols-2 lg:grid-cols-5">
          {[
            ['Exámenes con tarifa', formatNumber(t.exams)],
            ['Ingreso (tarifas)', formatCOP(t.revenue)],
            ['Costo real', formatCOP(t.cost)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums text-slate-900">{value}</dd>
            </div>
          ))}
          <div>
            <dt className="text-xs text-slate-500">Margen</dt>
            <dd className={clsx('text-lg font-semibold tabular-nums', t.margin < 0 ? 'text-danger-700' : 'text-slate-900')}>{formatCOP(t.margin)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Rentabilidad</dt>
            <dd className="mt-1">
              <MarginBadge pct={t.margin_percentage} />
            </dd>
          </div>
          {summary.data && summary.data.exams_without_rate > 0 && (
            <p className="flex items-start gap-2 text-sm text-warning-700 sm:col-span-2 lg:col-span-5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {summary.data.exams_without_rate} exámenes del periodo no tenían tarifa pactada: no suman ingreso ni margen.
            </p>
          )}
        </dl>
      )}
    </div>
  );
}

function TrendTab({ contractId }: { contractId: number }) {
  const [months, setMonths] = useState(12);
  const trend = useContractTrend(contractId, months);
  return (
    <ChartFrame
      title="Evolución mensual del margen"
      description="Margen real en pesos (tarifas cobradas − costos registrados)"
      loading={trend.isLoading}
      empty={!!trend.data && trend.data.every((p) => p.exams === 0)}
      emptyMessage="Aún no hay exámenes con tarifa en este contrato."
      table={<MonthlyTrendTable data={trend.data ?? []} metric="margin" />}
      actions={
        <SelectField
          aria-label="Meses"
          className="w-32"
          value={months}
          onChange={(v) => setMonths(Number(v))}
          options={[
            { value: 6, label: 'Últimos 6 meses' },
            { value: 12, label: 'Últimos 12 meses' },
          ]}
        />
      }
    >
      <MonthlyTrendChart data={trend.data ?? []} metric="margin" />
    </ChartFrame>
  );
}

function Info({ icon: Icon, children }: { icon: typeof User; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon className="h-4 w-4 text-slate-400" aria-hidden />
      {children}
    </span>
  );
}

export default function ContractDetailPage() {
  const { id } = useParams();
  const contractId = Number(id);
  const { user } = useAuth();
  const finance = permissions.viewFinance(user?.role);
  const contract = useContract(contractId);
  const [tab, setTab] = useState<Tab>('tarifas');

  if (contract.isLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary-500" aria-hidden /> Cargando contrato…
      </div>
    );
  }
  if (contract.isError || !contract.data) {
    return (
      <div className="py-20 text-center text-slate-600">
        No se encontró el contrato.{' '}
        <Link to="/contratos" className="text-primary-700 hover:underline">
          Volver
        </Link>
      </div>
    );
  }

  const c = contract.data;
  const tabs: { id: Tab; label: string }[] = [
    { id: 'tarifas', label: `Tarifas (${c.rates.length})` },
    ...(finance
      ? [
          { id: 'rentabilidad' as const, label: 'Rentabilidad' },
          { id: 'tendencia' as const, label: 'Tendencia' },
        ]
      : []),
  ];

  return (
    <>
      <Link to="/contratos" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Contratos
      </Link>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-slate-900">{c.entity_name}</h1>
            <ContractStatusBadge status={c.status} />
          </div>
          <p className="text-sm text-slate-500">
            {[c.entity_nit && `NIT ${c.entity_nit}`, c.contract_number && `Contrato ${c.contract_number}`, `Vigencia ${formatDate(c.start_date)} – ${c.end_date ? formatDate(c.end_date) : 'sin fecha de fin'}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {(c.contact_name || c.contact_phone || c.contact_email) && (
            <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
              {c.contact_name && <Info icon={User}>{c.contact_name}</Info>}
              {c.contact_phone && <Info icon={Phone}>{c.contact_phone}</Info>}
              {c.contact_email && <Info icon={Mail}>{c.contact_email}</Info>}
            </p>
          )}
          {c.notes && <p className="max-w-2xl text-sm text-slate-600">{c.notes}</p>}
        </div>
        {permissions.editContracts(user?.role) && (
          <Link to={`/contratos/${c.id}/editar`} className="btn-secondary self-start">
            <Pencil className="h-4 w-4" aria-hidden /> Editar
          </Link>
        )}
      </div>

      <div role="tablist" aria-label="Información del contrato" className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={clsx(
              '-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
              tab === t.id ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-500 hover:text-slate-800',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'tarifas' && <RatesTab contract={c} canEdit={permissions.editContracts(user?.role)} finance={finance} />}
        {tab === 'rentabilidad' && finance && <ProfitabilityTab contractId={c.id} />}
        {tab === 'tendencia' && finance && <TrendTab contractId={c.id} />}
      </div>
    </>
  );
}
