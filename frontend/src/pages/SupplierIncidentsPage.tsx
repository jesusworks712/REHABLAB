import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import clsx from 'clsx';
import { ArrowLeft, Camera, Download, Loader2, Mail, Paperclip, Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useParams } from 'react-router-dom';

import { ResolveIncidentModal } from '@/components/suppliers/SupplierModals';
import Badge from '@/components/ui/Badge';
import FormField from '@/components/ui/FormField';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useReportIncident, useSupplier } from '@/hooks/usePurchasing';
import { supplierService } from '@/services/api';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import { LAB_TIMEZONE, formatDate, formatDateTime, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import IncidentTypeFields from '@/components/suppliers/IncidentTypeFields';
import { INCIDENT_SEVERITY, INCIDENT_TYPES, IncidentSeverityBadge } from '@/lib/purchasing';
import type { EvidenceFile, IncidentCategory, IncidentSeverity, SupplierDetail, SupplierIncident } from '@/types';
import { PageSkeleton } from '@/components/ui/Skeleton';

/** Categoría de un incidente; los antiguos sin código quedan en "otro". */
type CategoryFilter = 'Oportunidad' | 'Calidad' | 'otro';
const categoryOf = (i: SupplierIncident): CategoryFilter =>
  i.incident_category === 'Oportunidad' || i.incident_category === 'Calidad' ? i.incident_category : 'otro';

/** Fecha (AAAA-MM-DD) de un instante en hora de Bogotá. */
const bogotaDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: LAB_TIMEZONE }).format(new Date(iso));

const IMG_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function EvidenceSection({ supplierId, incident, canUpload, onUploaded }: {
  supplierId: number;
  incident: SupplierIncident;
  canUpload: boolean;
  onUploaded: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const files = incident.evidence_files ?? [];

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      await supplierService.uploadEvidence(supplierId, incident.id, file);
      toast.success('Evidencia subida');
      onUploaded();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleDownload = async (ev: EvidenceFile) => {
    try {
      await supplierService.downloadEvidence(supplierId, incident.id, ev);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  if (!files.length && !canUpload) return null;

  return (
    <div className="mt-2">
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => handleDownload(f)}
              className="group flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600 hover:border-primary-300 hover:bg-primary-50 hover:text-primary-700"
              title={`${f.file_name} · ${(f.size_bytes / 1024).toFixed(0)} KB${f.caption ? ` · ${f.caption}` : ''}`}
            >
              {IMG_TYPES.has(f.content_type) ? (
                <Camera className="h-3.5 w-3.5 text-slate-400 group-hover:text-primary-500" aria-hidden />
              ) : (
                <Paperclip className="h-3.5 w-3.5 text-slate-400 group-hover:text-primary-500" aria-hidden />
              )}
              <span className="max-w-[10rem] truncate">{f.file_name}</span>
              <Download className="h-3 w-3 opacity-0 group-hover:opacity-100" aria-hidden />
            </button>
          ))}
        </div>
      )}
      {canUpload && (
        <label className={clsx(
          'mt-1 inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs',
          'text-primary-600 hover:bg-primary-50',
          uploading && 'pointer-events-none opacity-50',
        )}>
          <input
            ref={inputRef}
            type="file"
            className="sr-only"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={handleUpload}
            disabled={uploading}
          />
          {uploading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Camera className="h-3.5 w-3.5" aria-hidden />
          )}
          {uploading ? 'Subiendo…' : 'Adjuntar foto'}
        </label>
      )}
    </div>
  );
}

function IncidentForm({ supplier, onDone }: { supplier: SupplierDetail; onDone: () => void }) {
  const report = useReportIncident();
  const [category, setCategory] = useState<IncidentCategory | ''>('');
  const [typeId, setTypeId] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity | ''>('');
  const [description, setDescription] = useState('');
  const [evidence, setEvidence] = useState('');
  const [action, setAction] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [responsible, setResponsible] = useState('');
  const [orderId, setOrderId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const orders = supplier.orders.filter((o) => o.status !== 'borrador');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!category) errs.category = 'Elige Oportunidad o Calidad';
    if (!typeId) errs.type = 'Elige el sub criterio del incidente';
    if (!severity) errs.severity = 'Elige la severidad';
    if (description.trim().length < 5) errs.description = 'Describe qué pasó (mínimo 5 caracteres)';
    if (dueDate && dueDate < todayBogota()) errs.dueDate = 'La fecha límite no puede ser pasada';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      await report.mutateAsync({
        supplierId: supplier.id,
        data: {
          incident_type_id: Number(typeId),
          severity: severity as IncidentSeverity,
          description: description.trim(),
          order_id: orderId ? Number(orderId) : null,
          lot_id: null,
          evidence: emptyToNull(evidence),
          corrective_action: emptyToNull(action),
          due_date: dueDate || null,
          responsible: emptyToNull(responsible),
        },
      });
      toast.success('Incidente registrado');
      onDone();
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo registrar el incidente'));
    }
  };

  return (
    <form onSubmit={submit} noValidate className="card space-y-4 p-5">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-slate-900">Registrar incidente</h2>
        <button type="button" className="btn-ghost" onClick={onDone} aria-label="Cerrar formulario">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <IncidentTypeFields
          category={category}
          typeId={typeId}
          onCategoryChange={setCategory}
          onTypeChange={setTypeId}
          errors={{ category: errors.category, type: errors.type }}
          subCriterionClassName="md:col-span-2"
        />
        <SelectField
          label="Severidad"
          required
          value={severity}
          onChange={(v) => setSeverity(v as IncidentSeverity)}
          placeholder="Selecciona…"
          error={errors.severity}
          hint="Afecta la calificación del proveedor"
          options={(Object.keys(INCIDENT_SEVERITY) as IncidentSeverity[]).map((s) => ({ value: s, label: INCIDENT_SEVERITY[s].label }))}
        />
      </div>
      <FormField
        label="Descripción detallada"
        required
        multiline
        rows={4}
        value={description}
        onChange={setDescription}
        error={errors.description}
        placeholder="Qué pasó, cantidades afectadas, cómo y cuándo se detectó…"
      />
      <FormField
        label="Evidencia"
        multiline
        rows={3}
        value={evidence}
        onChange={setEvidence}
        placeholder="Número de remisión, registro de temperatura, fotos tomadas, resultado del control…"
      />
      <FormField label="Acción correctiva solicitada" multiline rows={3} value={action} onChange={setAction} />
      <div className="grid gap-4 md:grid-cols-3">
        <FormField label="Fecha límite" type="date" value={dueDate} min={todayBogota()} onChange={setDueDate} error={errors.dueDate} />
        <FormField label="Responsable" value={responsible} onChange={setResponsible} maxLength={150} placeholder="Quién debe ejecutar la acción" />
        <SelectField
          label="Pedido relacionado"
          value={orderId}
          onChange={setOrderId}
          placeholder={orders.length ? '(Opcional)' : 'Sin pedidos enviados'}
          options={orders.map((o) => ({ value: o.id, label: `${o.order_number} · ${formatDate(o.created_at.slice(0, 10))}` }))}
        />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onDone} disabled={report.isPending}>
          Cancelar
        </button>
        <button type="submit" className="btn-primary" disabled={report.isPending}>
          {report.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Registrar incidente
        </button>
      </div>
    </form>
  );
}

/** Incidentes de un proveedor (calidad y oportunidad), con registro en la misma página. */
export default function SupplierIncidentsPage() {
  const { id } = useParams();
  const supplierId = Number(id);
  const { user } = useAuth();
  const supplier = useSupplier(supplierId);
  const [formOpen, setFormOpen] = useState(false);
  const [resolving, setResolving] = useState<SupplierIncident | null>(null);
  const [category, setCategory] = useState<CategoryFilter | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const canReport = permissions.reportIncidents(user?.role);
  const canResolve = permissions.resolveIncidents(user?.role);

  if (supplier.isLoading) {
    return (
      <PageSkeleton label="Cargando incidentes…" />
    );
  }
  if (supplier.isError || !supplier.data) {
    return (
      <div className="py-20 text-center text-slate-600">
        No se encontró el proveedor.{' '}
        <Link to="/suppliers" className="text-primary-700 hover:underline">
          Volver
        </Link>
      </div>
    );
  }

  const s = supplier.data;
  const incidents = s.incidents.filter((i) => {
    const cat = categoryOf(i);
    const day = bogotaDay(i.created_at);
    return (!category || cat === category) && (!from || day >= from) && (!to || day <= to);
  });
  const open = s.incidents.filter((i) => !i.resolved_at).length;

  return (
    <div className="space-y-6">
      <Link to={`/suppliers/${s.id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {s.business_name}
      </Link>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="font-mono text-sm text-slate-500">{s.code}</p>
          <h1 className="text-2xl font-semibold text-slate-900">Incidentes de {s.business_name}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {s.incidents.length} registrados · {open} abiertos. Los incidentes alimentan la calificación del proveedor (últimos 12 meses).
          </p>
        </div>
        {canReport && !formOpen && (
          <button type="button" className="btn-primary" onClick={() => setFormOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Registrar incidente
          </button>
        )}
      </div>

      {formOpen && <IncidentForm supplier={s} onDone={() => setFormOpen(false)} />}

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
          <SelectField
            label="Categoría"
            value={category}
            onChange={(v) => setCategory(v as CategoryFilter | '')}
            placeholder="Todas"
            options={[
              { value: 'Oportunidad', label: 'Oportunidad' },
              { value: 'Calidad', label: 'Calidad' },
              { value: 'otro', label: 'Sin código (anteriores)' },
            ]}
          />
          <FormField label="Desde" type="date" value={from} onChange={setFrom} max={to || undefined} />
          <FormField label="Hasta" type="date" value={to} onChange={setTo} min={from || undefined} />
          {(category || from || to) && (
            <button
              type="button"
              className="btn-ghost mb-0.5"
              onClick={() => {
                setCategory('');
                setFrom('');
                setTo('');
              }}
            >
              Limpiar filtros
            </button>
          )}
        </div>
        <div className="relative overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
              <tr>
                <th scope="col" className="px-4 py-3">Fecha</th>
                <th scope="col" className="px-4 py-3">Categoría</th>
                <th scope="col" className="px-4 py-3">Código y sub criterio</th>
                <th scope="col" className="px-4 py-3">Descripción</th>
                <th scope="col" className="px-4 py-3">Estado</th>
                <th scope="col" className="px-4 py-3">Acción correctiva</th>
                <th scope="col" className="px-4 py-3">Responsable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {incidents.map((i) => {
                const cat = categoryOf(i);
                const overdue = !i.resolved_at && i.due_date && i.due_date < todayBogota();
                return (
                  <tr key={i.id} className={clsx(!i.resolved_at && 'bg-warning-50/30')}>
                    <td className="whitespace-nowrap px-4 py-3 text-xs">
                      {formatDateTime(i.created_at)}
                      <span className="block text-slate-500">{i.reported_by_name ?? '—'}</span>
                    </td>
                    <td className="px-4 py-3">{cat === 'otro' ? <Badge>Sin código</Badge> : <Badge tone={cat === 'Calidad' ? 'info' : 'neutral'}>{cat}</Badge>}</td>
                    <td className="min-w-[14rem] max-w-xs px-4 py-3">
                      {i.incident_type_code ? (
                        <>
                          <span className="font-mono text-xs font-semibold text-primary-700">{i.incident_type_code}</span>
                          <span className="block font-medium text-slate-900">{i.incident_type_name}</span>
                        </>
                      ) : (
                        <span className="font-medium text-slate-900">{INCIDENT_TYPES[i.incident_type] ?? i.incident_type}</span>
                      )}
                      <span className="mt-1 block">
                        <IncidentSeverityBadge severity={i.severity} />
                      </span>
                    </td>
                    <td className="min-w-[16rem] max-w-md px-4 py-3">
                      <p className="whitespace-pre-line text-slate-700">{i.description}</p>
                      {i.evidence && (
                        <p className="mt-1 whitespace-pre-line text-xs text-slate-500">
                          <span className="font-medium">Evidencia:</span> {i.evidence}
                        </p>
                      )}
                      {(i.order_number || i.lot_number) && (
                        <p className="mt-1 flex flex-wrap gap-1">
                          {i.order_number && <Badge tone="neutral">{i.order_number}</Badge>}
                          {i.lot_number && <Badge tone="neutral">Lote {i.lot_number}</Badge>}
                        </p>
                      )}
                      <EvidenceSection
                        supplierId={s.id}
                        incident={i}
                        canUpload={canReport}
                        onUploaded={() => supplier.refetch()}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        {i.resolved_at ? <Badge tone="success">Resuelto</Badge> : <Badge tone="warning">Abierto</Badge>}
                        {i.resolved_at && (
                          <span className="max-w-[14rem] text-xs text-slate-500">
                            {formatDateTime(i.resolved_at)}
                            {i.resolved_by_name && ` · ${i.resolved_by_name}`}: {i.resolution}
                          </span>
                        )}
                        {!i.resolved_at && canResolve && (
                          <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => setResolving(i)}>
                            Resolver
                          </button>
                        )}
                        {!i.resolved_at &&
                          (s.email ? (
                            <a
                              href={correoIncidente(s, i)}
                              className="inline-flex items-center gap-1 text-xs text-primary-700 hover:underline"
                              title="Abre su programa de correo con el mensaje listo; adjunte las fotos y envíelo usted"
                            >
                              <Mail className="h-3.5 w-3.5" aria-hidden /> Preparar correo
                            </a>
                          ) : (
                            <span className="text-xs text-slate-400">Proveedor sin correo registrado</span>
                          ))}
                      </div>
                    </td>
                    <td className="min-w-[12rem] px-4 py-3">
                      {i.corrective_action ? <p className="whitespace-pre-line text-slate-700">{i.corrective_action}</p> : <span className="text-slate-400">—</span>}
                      {i.due_date && (
                        <p className={clsx('mt-1 text-xs', overdue ? 'font-medium text-danger-700' : 'text-slate-500')}>
                          Límite {formatDate(i.due_date)}
                          {overdue && ' · vencida'}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">{i.responsible ?? <span className="text-slate-400">—</span>}</td>
                  </tr>
                );
              })}
              {!incidents.length && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    {s.incidents.length ? 'Ningún incidente coincide con los filtros.' : 'Sin incidentes registrados con este proveedor.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <ResolveIncidentModal incident={resolving} onClose={() => setResolving(null)} />
    </div>
  );
}


/**
 * Correo al proveedor con el incidente (Jair: «se informa vía correo electrónico con evidencia
 * fotográfica»). Solo prepara el mensaje en el programa de correo del equipo: nada se envía solo,
 * y las fotos se adjuntan a mano.
 */
function correoIncidente(s: SupplierDetail, i: SupplierIncident): string {
  const tipo = i.incident_type_code ? `${i.incident_type_code} — ${i.incident_type_name ?? ''}` : (i.incident_type_name ?? 'Incidente');
  const asunto = `Incidente ${i.incident_type_code ?? ''} ${i.order_number ? `· pedido ${i.order_number}` : ''} · Rehabilitar Laboratorio Clínico`.replace(/\s+/g, ' ');
  const cuerpo = [
    `Señores ${s.business_name}${s.contact_name ? `, atención ${s.contact_name}` : ''}:`,
    '',
    `Les informamos un incidente registrado el ${formatDateTime(i.created_at)}:`,
    `- Tipo: ${tipo}`,
    i.order_number ? `- Pedido: ${i.order_number}` : null,
    i.lot_number ? `- Lote: ${i.lot_number}` : null,
    `- Descripción: ${i.description}`,
    i.corrective_action ? `- Acción que solicitamos: ${i.corrective_action}` : null,
    i.due_date ? `- Fecha límite: ${formatDate(i.due_date)}` : null,
    '',
    'Adjuntamos la evidencia fotográfica.',
    '',
    'Cordialmente,',
    'Bodega — Rehabilitar Laboratorio Clínico S.A.S.',
  ]
    .filter((l) => l !== null)
    .join('\n');
  return `mailto:${encodeURIComponent(s.email ?? '')}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
}
