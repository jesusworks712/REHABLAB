import { useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useSearchParams } from 'react-router-dom';

import Badge, { SEVERITY_LABELS, SeverityBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useAlerts, useGenerateAlerts, useResolveAlert } from '@/hooks/useAlerts';
import { getErrorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import type { Alert, AlertSeverity, AlertStatus, AlertType } from '@/types';
import { softenCaps } from '@/lib/text';

const TYPE_LABELS: Record<AlertType, string> = {
  vencimiento_lote: 'Vencimiento de lote',
  stock_minimo: 'Stock mínimo',
  stock_maximo: 'Stock máximo',
  vencimiento_invima: 'Registro INVIMA',
  sin_movimiento: 'Sin movimiento',
  vencimiento_contrato: 'Contrato',
};

const STATUS_LABELS: Record<AlertStatus, string> = {
  activa: 'Activas',
  leida: 'Leídas',
  resuelta: 'Resueltas',
  ignorada: 'Ignoradas',
};

// Tipos que el sistema genera hoy
const TYPE_OPTIONS = (['vencimiento_lote', 'stock_minimo', 'vencimiento_invima', 'vencimiento_contrato'] as AlertType[]).map((t) => ({
  value: t,
  label: TYPE_LABELS[t],
}));
const SEVERITY_OPTIONS = (['critical', 'high', 'warning', 'info'] as AlertSeverity[]).map((s) => ({ value: s, label: SEVERITY_LABELS[s] }));
const STATUS_OPTIONS = (Object.keys(STATUS_LABELS) as AlertStatus[]).map((s) => ({ value: s, label: STATUS_LABELS[s] }));

function ResolveModal({ alert, onClose }: { alert: Alert | null; onClose: () => void }) {
  const [notas, setNotas] = useState('');
  const [error, setError] = useState<string>();
  const resolve = useResolveAlert();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!alert) return;
    if (notas.trim().length < 3) {
      setError('Cuenta brevemente qué se hizo (mínimo 3 caracteres)');
      return;
    }
    try {
      await resolve.mutateAsync({ id: alert.id, notas: notas.trim() });
      toast.success('Alerta resuelta');
      setNotas('');
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, 'No se pudo resolver la alerta'));
    }
  };

  return (
    <Modal
      open={!!alert}
      onClose={() => {
        setNotas('');
        setError(undefined);
        onClose();
      }}
      busy={resolve.isPending}
      title="Resolver alerta"
      description={softenCaps(alert?.title)}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={resolve.isPending}>
            Cancelar
          </button>
          <button type="submit" form="resolve-form" className="btn-primary" disabled={resolve.isPending}>
            {resolve.isPending ? 'Guardando…' : 'Marcar como resuelta'}
          </button>
        </>
      }
    >
      <form id="resolve-form" onSubmit={handleSubmit} noValidate className="space-y-3">
        <p className="text-sm text-slate-600">{softenCaps(alert?.message)}</p>
        <FormField
          label="¿Qué se hizo?"
          required
          multiline
          value={notas}
          onChange={(v) => {
            setNotas(v);
            setError(undefined);
          }}
          error={error}
          placeholder="Ej.: se pidió a compras el 01/12; se trasladó el lote para usarlo primero; se devolvió al proveedor…"
          hint="Queda registrado para auditorías de habilitación"
        />
      </form>
    </Modal>
  );
}

export default function AlertsPage() {
  const { user } = useAuth();
  const canManage = permissions.manageAlerts(user?.role);

  const [params, setParams] = useSearchParams();
  const status = (params.get('estado') ?? 'activa') as AlertStatus | 'todas';
  const type = (params.get('tipo') ?? '') as AlertType | '';
  const severity = (params.get('nivel') ?? '') as AlertSeverity | '';
  const page = Number(params.get('pagina') ?? '1') || 1;

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('pagina' in changes)) next.delete('pagina');
    setParams(next, { replace: true });
  };

  const alerts = useAlerts({
    status: status === 'todas' ? undefined : status,
    alert_type: type || undefined,
    severity: severity || undefined,
    page,
    per_page: 25,
  });
  const generate = useGenerateAlerts();
  const [resolving, setResolving] = useState<Alert | null>(null);

  const handleGenerate = async () => {
    try {
      const results = Object.values(await generate.mutateAsync());
      const sum = (key: 'creadas' | 'actualizadas' | 'cerradas') => results.reduce((n, r) => n + r[key], 0);
      const [creadas, actualizadas, cerradas] = [sum('creadas'), sum('actualizadas'), sum('cerradas')];
      toast.success(
        creadas + actualizadas + cerradas === 0
          ? 'Revisión completa: no hay cambios'
          : `Revisión completa: ${creadas} nuevas, ${actualizadas} actualizadas, ${cerradas} cerradas`,
      );
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo revisar el inventario'));
    }
  };

  const columns: Column<Alert>[] = [
    { key: 'severity', header: 'Nivel', render: (a) => <SeverityBadge severity={a.severity} /> },
    {
      key: 'title',
      header: 'Alerta',
      render: (a) => (
        <div className="min-w-[14rem]">
          <p className="font-medium text-slate-900">{softenCaps(a.title)}</p>
          <p className="text-xs text-slate-500">{softenCaps(a.message)}</p>
          {a.action_taken && (
            <p className="mt-1 text-xs text-success-700">
              <CheckCircle2 className="mr-1 inline h-3 w-3" aria-hidden />
              {a.action_taken}
            </p>
          )}
        </div>
      ),
    },
    { key: 'type', header: 'Tipo', hideOnMobile: true, render: (a) => <Badge>{TYPE_LABELS[a.alert_type]}</Badge> },
    {
      key: 'product',
      header: 'Producto / contrato',
      hideOnMobile: true,
      render: (a) =>
        a.product_id ? (
          <Link to={`/productos/${a.product_id}`} className="text-primary-700 hover:underline">
            {a.product_name ?? 'Ver producto'}
          </Link>
        ) : a.contract_id ? (
          <Link to={`/contratos/${a.contract_id}`} className="text-primary-700 hover:underline">
            {a.contract_name ?? 'Ver contrato'}
          </Link>
        ) : (
          '—'
        ),
    },
    {
      key: 'date',
      header: 'Fecha',
      hideOnMobile: true,
      render: (a) => (
        <span className="whitespace-nowrap text-xs">
          {formatDateTime(a.created_at)}
          {a.resolved_at && <span className="block text-slate-500">Resuelta {formatDateTime(a.resolved_at)}</span>}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (a) =>
        canManage && (a.status === 'activa' || a.status === 'leida') ? (
          <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => setResolving(a)}>
            Resolver
          </button>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Alertas"
        description="Lotes por vencer, stock bajo el mínimo, registros INVIMA y contratos por vencer. Se revisan solas al iniciar el sistema."
        actions={
          canManage && (
            <button type="button" className="btn-primary" onClick={handleGenerate} disabled={generate.isPending}>
              <RefreshCw className={generate.isPending ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden />
              {generate.isPending ? 'Revisando…' : 'Revisar alertas ahora'}
            </button>
          )
        }
      />

      <DataTable
        data={alerts.data?.data}
        columns={columns}
        rowKey={(a) => a.id}
        loading={alerts.isFetching}
        emptyMessage={status === 'activa' && !type && !severity ? 'No hay alertas activas. ¡Todo en orden!' : 'No hay alertas con estos filtros'}
        pagination={{
          page,
          pages: alerts.data?.pages ?? 1,
          total: alerts.data?.total ?? 0,
          onPageChange: (p) => update({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <>
            <SelectField
              aria-label="Filtrar por estado"
              className="sm:w-48"
              value={status === 'activa' ? '' : status}
              onChange={(v) => update({ estado: v || null })}
              placeholder="Activas"
              options={[...STATUS_OPTIONS.filter((o) => o.value !== 'activa'), { value: 'todas', label: 'Todas' }]}
            />
            <SelectField
              aria-label="Filtrar por tipo"
              className="sm:w-56"
              value={type}
              onChange={(v) => update({ tipo: v || null })}
              placeholder="Todos los tipos"
              options={TYPE_OPTIONS}
            />
            <SelectField
              aria-label="Filtrar por severidad"
              className="sm:w-44"
              value={severity}
              onChange={(v) => update({ nivel: v || null })}
              placeholder="Toda severidad"
              options={SEVERITY_OPTIONS}
            />
          </>
        }
      />

      <ResolveModal alert={resolving} onClose={() => setResolving(null)} />
    </>
  );
}
