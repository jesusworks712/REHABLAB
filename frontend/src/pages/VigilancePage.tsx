import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronRight, Download, Plus } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { vigilanceService } from '@/services/vigilanceApi';
import type {
  EventKind,
  EventSeverity,
  VigilanceEvent,
  VigilanceEventCreate,
  VigilanceEventUpdate,
  VigilanceStatus,
} from '@/services/vigilanceApi';

const STATUS_META: Record<VigilanceStatus, { label: string; tone: BadgeTone }> = {
  abierto: { label: 'Abierto', tone: 'danger' },
  en_analisis: { label: 'En análisis', tone: 'warning' },
  reportado: { label: 'Reportado', tone: 'info' },
  cerrado: { label: 'Cerrado', tone: 'neutral' },
};

const KIND_LABELS: Record<EventKind, string> = {
  incidente: 'Incidente',
  evento_adverso: 'Evento adverso',
  falla_calidad: 'Falla de calidad',
};

const SEVERITY_LABELS: Record<EventSeverity, string> = {
  no_serio: 'No serio',
  serio: 'Serio',
};

function LabeledField({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="label">{label}{required && <span className="ml-1 text-red-500">*</span>}</label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function NuevoEventoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState<Partial<VigilanceEventCreate>>({
    event_date: today,
    event_kind: 'incidente',
    severity: 'no_serio',
    affected_results: false,
  });
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm({ event_date: today, event_kind: 'incidente', severity: 'no_serio', affected_results: false });
      setErr(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const create = useMutation({
    mutationFn: (data: VigilanceEventCreate) => vigilanceService.create(data),
    onSuccess: (r) => {
      toast.success(`Evento ${r.data.code} registrado`);
      qc.invalidateQueries({ queryKey: ['vigilance'] });
      onClose();
    },
    onError: (e) => setErr(getErrorMessage(e)),
  });

  const set = (k: keyof VigilanceEventCreate) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [k]: e.target.value || null }));

  const isValid = !!form.event_date && !!form.description && form.description.length >= 10;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Registrar evento de reactivovigilancia"
      footer={
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancelar</button>
          <button
            className="btn-primary"
            disabled={!isValid || create.isPending}
            onClick={() => isValid && create.mutate(form as VigilanceEventCreate)}
          >
            Registrar evento
          </button>
        </div>
      }
    >
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <LabeledField label="Fecha del evento" required>
            <input type="date" className="input w-full" value={form.event_date ?? ''} onChange={set('event_date')} />
          </LabeledField>
          <LabeledField label="Tipo de evento" required>
            <select className="input w-full" value={form.event_kind} onChange={set('event_kind')}>
              <option value="incidente">Incidente</option>
              <option value="evento_adverso">Evento adverso</option>
              <option value="falla_calidad">Falla de calidad</option>
            </select>
          </LabeledField>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <LabeledField label="Gravedad">
            <select className="input w-full" value={form.severity} onChange={set('severity')}>
              <option value="no_serio">No serio</option>
              <option value="serio">Serio</option>
            </select>
          </LabeledField>
          <LabeledField label="Reactivo / producto">
            <input className="input w-full" value={form.product_name ?? ''} onChange={set('product_name')} placeholder="Nombre del reactivo" />
          </LabeledField>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <LabeledField label="Número de lote">
            <input className="input w-full" value={form.lot_number ?? ''} onChange={set('lot_number')} />
          </LabeledField>
          <LabeledField label="Fecha de vencimiento del lote">
            <input type="date" className="input w-full" value={form.expiry_date ?? ''} onChange={set('expiry_date')} />
          </LabeledField>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <LabeledField label="Registro INVIMA">
            <input className="input w-full" value={form.invima_registry ?? ''} onChange={set('invima_registry')} />
          </LabeledField>
          <LabeledField label="Marca / fabricante">
            <input className="input w-full" value={form.brand ?? ''} onChange={set('brand')} />
          </LabeledField>
        </div>
        <LabeledField label="Descripción del evento" required>
          <textarea className="input w-full" rows={3} value={form.description ?? ''} onChange={set('description')} placeholder="Mínimo 10 caracteres" />
        </LabeledField>
        <LabeledField label="Acciones inmediatas tomadas">
          <textarea className="input w-full" rows={2} value={form.actions_taken ?? ''} onChange={set('actions_taken')} />
        </LabeledField>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.affected_results ?? false}
            onChange={(e) => setForm((prev) => ({ ...prev, affected_results: e.target.checked }))}
          />
          Este evento afectó resultados entregados a pacientes
        </label>
      </div>
    </Modal>
  );
}

function GestionModal({ event, open, onClose }: { event: VigilanceEvent; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<VigilanceEventUpdate>({});
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm({
        status: event.status,
        severity: event.severity,
        analysis: event.analysis ?? '',
        actions_taken: event.actions_taken ?? '',
        reported_invima_at: event.reported_invima_at ?? '',
        invima_reference: event.invima_reference ?? '',
        reported_secretaria_at: event.reported_secretaria_at ?? '',
        secretaria_reference: event.secretaria_reference ?? '',
      });
      setErr(null);
    }
  }, [open, event]);

  const save = useMutation({
    mutationFn: (data: VigilanceEventUpdate) => vigilanceService.update(event.id, data),
    onSuccess: () => {
      toast.success('Evento actualizado');
      qc.invalidateQueries({ queryKey: ['vigilance'] });
      onClose();
    },
    onError: (e) => setErr(getErrorMessage(e)),
  });

  const set = (k: keyof VigilanceEventUpdate) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [k]: e.target.value || null }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Gestionar evento ${event.code}`}
      footer={
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancelar</button>
          <button className="btn-primary" onClick={() => save.mutate(form)} disabled={save.isPending}>Guardar</button>
        </div>
      }
    >
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <LabeledField label="Estado">
            <select className="input w-full" value={form.status ?? ''} onChange={set('status')}>
              <option value="abierto">Abierto</option>
              <option value="en_analisis">En análisis</option>
              <option value="reportado">Reportado</option>
              <option value="cerrado">Cerrado</option>
            </select>
          </LabeledField>
          <LabeledField label="Gravedad">
            <select className="input w-full" value={form.severity ?? ''} onChange={set('severity')}>
              <option value="no_serio">No serio</option>
              <option value="serio">Serio</option>
            </select>
          </LabeledField>
        </div>
        <LabeledField label="Análisis">
          <textarea className="input w-full" rows={3} value={form.analysis ?? ''} onChange={set('analysis')} />
        </LabeledField>
        <LabeledField label="Acciones correctivas">
          <textarea className="input w-full" rows={2} value={form.actions_taken ?? ''} onChange={set('actions_taken')} />
        </LabeledField>
        <div className="rounded-lg border border-line p-3">
          <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Reporte INVIMA</p>
          <div className="grid grid-cols-2 gap-3">
            <LabeledField label="Fecha de reporte">
              <input type="date" className="input w-full" value={form.reported_invima_at ?? ''} onChange={set('reported_invima_at')} />
            </LabeledField>
            <LabeledField label="Referencia">
              <input className="input w-full" value={form.invima_reference ?? ''} onChange={set('invima_reference')} />
            </LabeledField>
          </div>
        </div>
        <div className="rounded-lg border border-line p-3">
          <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Reporte Secretaría de Salud</p>
          <div className="grid grid-cols-2 gap-3">
            <LabeledField label="Fecha de reporte">
              <input type="date" className="input w-full" value={form.reported_secretaria_at ?? ''} onChange={set('reported_secretaria_at')} />
            </LabeledField>
            <LabeledField label="Referencia">
              <input className="input w-full" value={form.secretaria_reference ?? ''} onChange={set('secretaria_reference')} />
            </LabeledField>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export default function VigilancePage() {
  const { user } = useAuth();
  const p = permissions;
  const canCreate = p.registerVigilance(user?.role);

  const [newOpen, setNewOpen] = useState(false);
  const [selected, setSelected] = useState<VigilanceEvent | null>(null);
  const [statusFilter, setStatusFilter] = useState<VigilanceStatus | ''>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['vigilance', statusFilter, dateFrom, dateTo],
    queryFn: () => vigilanceService.list({
      status: (statusFilter as VigilanceStatus) || undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
    }).then((r) => r.data),
  });

  const items = data?.items ?? [];
  const canManage = data?.can_manage ?? false;

  const cols: Column<VigilanceEvent>[] = [
    { key: 'code', header: 'Código', render: (e) => e.code },
    { key: 'event_date', header: 'Fecha', render: (e) => formatDate(e.event_date) },
    { key: 'event_kind', header: 'Tipo', render: (e) => KIND_LABELS[e.event_kind] },
    {
      key: 'severity',
      header: 'Gravedad',
      render: (e) => <Badge tone={e.severity === 'serio' ? 'danger' : 'neutral'}>{SEVERITY_LABELS[e.severity]}</Badge>,
    },
    { key: 'product_name', header: 'Reactivo', render: (e) => e.product?.name ?? e.product_name ?? '—' },
    {
      key: 'status',
      header: 'Estado',
      render: (e) => {
        const m = STATUS_META[e.status];
        return <Badge tone={m.tone}>{m.label}</Badge>;
      },
    },
    {
      key: 'affected_results',
      header: 'Afectó resultados',
      render: (e) => e.affected_results ? <Badge tone="danger">Sí</Badge> : <Badge tone="neutral">No</Badge>,
    },
    {
      key: 'action',
      header: '',
      render: (e) =>
        canManage ? (
          <button className="flex items-center gap-1 text-sm text-accent hover:underline" onClick={() => setSelected(e)}>
            Gestionar <ChevronRight className="h-4 w-4" />
          </button>
        ) : null,
    },
  ];

  const hasOpen = items.some((e) => e.status === 'abierto');
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="page-container">
      <PageHeader
        title="Reactivovigilancia"
        description="Registro y seguimiento de eventos con reactivos de diagnóstico in vitro"
        actions={
          <div className="flex gap-2">
            {canCreate && (
              <button className="btn-primary flex items-center gap-2" onClick={() => setNewOpen(true)}>
                <Plus className="h-4 w-4" /> Registrar evento
              </button>
            )}
            <a
              href={`/api/v1/vigilance/report?date_from=${dateFrom || '2000-01-01'}&date_to=${dateTo || today}`}
              download
              className="btn-secondary flex items-center gap-2"
            >
              <Download className="h-4 w-4" /> Exportar
            </a>
          </div>
        }
      />

      {hasOpen && (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Hay eventos <strong>abiertos</strong> que requieren análisis y seguimiento.</span>
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-3">
        <select className="input w-44" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as VigilanceStatus | '')}>
          <option value="">Todos los estados</option>
          {(Object.entries(STATUS_META) as [VigilanceStatus, { label: string }][]).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
        <input type="date" className="input w-40" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} title="Desde" />
        <input type="date" className="input w-40" value={dateTo} onChange={(e) => setDateTo(e.target.value)} title="Hasta" />
      </div>

      {isLoading ? (
        <SkeletonRows columns={8} rows={5} />
      ) : (
        <DataTable
          columns={cols}
          data={items}
          rowKey={(e) => e.id}
          emptyMessage="No hay eventos registrados para los filtros seleccionados."
        />
      )}

      <NuevoEventoModal open={newOpen} onClose={() => setNewOpen(false)} />
      {selected && <GestionModal event={selected} open onClose={() => setSelected(null)} />}
    </div>
  );
}
