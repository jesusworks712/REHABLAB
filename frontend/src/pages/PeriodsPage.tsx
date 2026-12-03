import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Unlock } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatDateTime, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { periodService } from '@/services/labApi';
import type { Period, PeriodStatus } from '@/types';

const STATUS: Record<PeriodStatus, { label: string; tone: BadgeTone }> = {
  abierto: { label: 'Abierto', tone: 'success' },
  cerrado: { label: 'Cerrado', tone: 'danger' },
  reabierto: { label: 'Reabierto', tone: 'warning' },
};

/** Cierre mensual: un período cerrado no admite movimientos, exámenes, Kardex ni importaciones con fecha de ese mes. */
export default function PeriodsPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const canReopen = permissions.reopenPeriod(user?.role);
  const [closing, setClosing] = useState<Period | null>(null);
  const [reopening, setReopening] = useState<Period | null>(null);
  const [reason, setReason] = useState('');
  const periods = useQuery({ queryKey: ['periods', 'list'], queryFn: async () => (await periodService.list()).data });

  const done = (msg: string) => {
    toast.success(msg);
    setClosing(null);
    setReopening(null);
    qc.invalidateQueries({ queryKey: ['periods'] });
    qc.invalidateQueries({ queryKey: ['reconciliation'] });
  };
  const close = useMutation({
    mutationFn: (p: Period) => periodService.close(p.year, p.month),
    onSuccess: (_d, p) => done(`${p.label} cerrado`),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const reopen = useMutation({
    mutationFn: (p: Period) => periodService.reopen(p.year, p.month, reason.trim()),
    onSuccess: (_d, p) => done(`${p.label} reabierto`),
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const columns: Column<Period>[] = [
    {
      key: 'label',
      header: 'Período',
      sortValue: (p) => `${p.year}-${String(p.month).padStart(2, '0')}`,
      render: (p) => (
        <span className="font-medium text-slate-900">
          {p.label} {p.is_current && <Badge tone="info">Mes en curso</Badge>}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Estado',
      render: (p) => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge>
          {p.closed_at && p.status === 'cerrado' && <span className="text-xs text-slate-500">{p.closed_by} · {formatDateTime(p.closed_at)}</span>}
          {p.status === 'reabierto' && (
            <span className="text-xs text-slate-500">
              {p.reopened_by} · {formatDateTime(p.reopened_at)}: {p.reopen_reason}
            </span>
          )}
        </div>
      ),
    },
    { key: 'prod', header: 'Producción importada', align: 'right', render: (p) => <span className="tabular-nums">{formatNumber(p.production_records)}</span> },
    {
      key: 'recon',
      header: 'Conciliación',
      render: (p) =>
        p.reconciliation_rows ? (
          <Link to="/conciliacion" className="text-primary-700 hover:underline">
            {p.reconciliation_rows} productos
            {p.unjustified_differences > 0 && <span className="ml-1 text-warning-700">· {p.unjustified_differences} sin justificar</span>}
          </Link>
        ) : (
          <span className="text-slate-400">Sin generar</span>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (p) =>
        p.status === 'cerrado' ? (
          canReopen ? (
            <button
              type="button"
              className="btn-ghost px-2 py-1 text-xs"
              onClick={() => {
                setReason('');
                setReopening(p);
              }}
            >
              <Unlock className="h-4 w-4" aria-hidden /> Reabrir
            </button>
          ) : null
        ) : !p.is_current ? (
          <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => setClosing(p)}>
            <Lock className="h-4 w-4" aria-hidden /> Cerrar
          </button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cierre de períodos"
        description="Al cerrar un mes queda bloqueado: no se registran movimientos, exámenes, Kardex, recepciones ni producción con fecha de ese mes. Solo un administrador puede reabrirlo, con motivo."
      />
      <div>
        <DataTable data={periods.data} columns={columns} rowKey={(p) => `${p.year}-${p.month}`} loading={periods.isLoading} pageSize={24} />
      </div>

      <Modal
        open={!!closing}
        onClose={() => setClosing(null)}
        title={`Cerrar ${closing?.label ?? ''}`}
        busy={close.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setClosing(null)}>
              Cancelar
            </button>
            <button type="button" className="btn-danger" disabled={close.isPending} onClick={() => closing && close.mutate(closing)}>
              Cerrar período
            </button>
          </>
        }
      >
        <div className="space-y-2 text-sm text-slate-600">
          <p>Después del cierre nadie podrá registrar ni corregir datos con fecha de {closing?.label}.</p>
          {closing && !closing.reconciliation_rows && <p className="text-warning-700">La conciliación de este mes no se ha generado.</p>}
          {closing && closing.unjustified_differences > 0 && (
            <p className="text-warning-700">Hay {closing.unjustified_differences} diferencias de conciliación sin justificar.</p>
          )}
        </div>
      </Modal>

      <Modal
        open={!!reopening}
        onClose={() => setReopening(null)}
        title={`Reabrir ${reopening?.label ?? ''}`}
        description="La reapertura queda en la auditoría con el motivo."
        busy={reopen.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setReopening(null)}>
              Cancelar
            </button>
            <button type="button" className="btn-primary" disabled={reason.trim().length < 5 || reopen.isPending} onClick={() => reopening && reopen.mutate(reopening)}>
              Reabrir
            </button>
          </>
        }
      >
        <FormField label="Motivo" required multiline rows={3} value={reason} onChange={setReason} hint="Mínimo 5 caracteres" />
      </Modal>
    </div>
  );
}
