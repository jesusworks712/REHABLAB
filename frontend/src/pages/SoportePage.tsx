/**
 * Módulo de soporte y mejoras (migración 023).
 * Todos los usuarios pueden reportar fallos o pedir mejoras al administrador.
 * El admin ve todos los tickets y les responde.
 */
import { useState, useRef, useCallback, DragEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Plus, Send, Trash2, Paperclip, X, CheckCircle2,
  Clock, AlertCircle, Archive, MessageSquare, Download,
  FileText, FileSpreadsheet, Film, Image, Upload, User as UserIcon,
} from 'lucide-react';
import toast from 'react-hot-toast';

import { useAuth } from '@/hooks/useAuth';
import { supportService } from '@/services/supportApi';
import type { TicketDetail, TicketSummary, TicketType, TicketStatus, TicketPriority } from '@/types/support';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { softenCaps } from '@/lib/text';

// ---------------------------------------------------------------------------
// Helpers visuales
// ---------------------------------------------------------------------------

const TYPE_LABEL: Record<TicketType, string> = {
  error: 'Fallo / Error',
  mejora: 'Mejora',
  pregunta: 'Pregunta',
};

const TYPE_COLOR: Record<TicketType, string> = {
  error: 'bg-danger-100 text-danger-700',
  mejora: 'bg-blue-100 text-blue-700',
  pregunta: 'bg-amber-100 text-amber-700',
};

const STATUS_LABEL: Record<TicketStatus, string> = {
  borrador: 'Borrador',
  enviado: 'Enviado',
  en_revision: 'En revisión',
  resuelto: 'Resuelto',
  archivado: 'Archivado',
};

const STATUS_COLOR: Record<TicketStatus, string> = {
  borrador: 'bg-slate-100 text-slate-600',
  enviado: 'bg-warning-100 text-warning-700',
  en_revision: 'bg-blue-100 text-blue-700',
  resuelto: 'bg-success-100 text-success-700',
  archivado: 'bg-slate-100 text-slate-500',
};

const STATUS_ICON: Record<TicketStatus, React.ElementType> = {
  borrador: Clock,
  enviado: Send,
  en_revision: AlertCircle,
  resuelto: CheckCircle2,
  archivado: Archive,
};

const PRIORITY_LABEL: Record<TicketPriority, string> = {
  normal: 'Normal',
  media: 'Media',
  alta: 'Alta',
  urgente: 'Urgente',
};

const PRIORITY_COLOR: Record<TicketPriority, string> = {
  normal: 'bg-slate-100 text-slate-600',
  media: 'bg-amber-100 text-amber-700',
  alta: 'bg-orange-100 text-orange-700',
  urgente: 'bg-danger-100 text-danger-700',
};

/** Icono y color según tipo de archivo adjunto */
function fileIcon(mime: string) {
  if (mime.startsWith('image/'))   return { Icon: Image,           color: 'text-blue-500',   bg: 'bg-blue-50'   };
  if (mime.startsWith('video/'))   return { Icon: Film,            color: 'text-purple-500', bg: 'bg-purple-50' };
  if (mime === 'application/pdf')  return { Icon: FileText,        color: 'text-danger-500', bg: 'bg-danger-50' };
  if (mime.includes('excel') || mime.includes('spreadsheet'))
                                   return { Icon: FileSpreadsheet, color: 'text-success-600', bg: 'bg-success-50' };
  if (mime.includes('word') || mime.includes('msword'))
                                   return { Icon: FileText,        color: 'text-blue-700',   bg: 'bg-blue-50'   };
  return                                  { Icon: Paperclip,       color: 'text-slate-500',  bg: 'bg-slate-100' };
}

function formatBytes(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
}

const ROLE_LABEL: Record<string, string> = {
  admin: 'Administrador', coordinador: 'Coordinador', auxiliar: 'Auxiliar',
  compras: 'Compras', gerencia: 'Gerencia', auditor: 'Auditor',
  bacteriologo: 'Bacteriólogo', estadistica: 'Estadística',
  visor_bodega: 'Visor bodega',
};

// ---------------------------------------------------------------------------
// Badge de estado
// ---------------------------------------------------------------------------

function StatusBadge({ status }: { status: TicketStatus }) {
  const Icon = STATUS_ICON[status];
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold', STATUS_COLOR[status])}>
      <Icon className="h-3 w-3" aria-hidden />
      {STATUS_LABEL[status]}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Formulario de creación / edición de borrador
// ---------------------------------------------------------------------------

const ACCEPT_FILES = [
  'image/*', 'video/*',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx',
].join(',');

interface DraftFormProps {
  existing?: TicketDetail | null;
  onSaved: (t: TicketDetail) => void;
  onSubmitted?: (t: TicketDetail) => void;
  onCancel?: () => void;
}

function DraftForm({ existing, onSaved, onSubmitted, onCancel }: DraftFormProps) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(existing?.title ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [ticketType, setTicketType] = useState<TicketType>(existing?.ticket_type ?? 'error');
  const [priority, setPriority] = useState<TicketPriority>((existing?.priority as TicketPriority) ?? 'normal');
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ticket, setTicket] = useState<TicketDetail | null>(existing ?? null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ticketRef = useRef<TicketDetail | null>(existing ?? null);

  // Mantener ticketRef sincronizado para el closure del autoSave
  const updateTicket = (t: TicketDetail) => {
    setTicket(t);
    ticketRef.current = t;
    onSaved(t);
  };

  // Auto-guardado con debounce de 1.5 s
  const autoSave = useCallback(
    async (t: string, d: string, ty: TicketType, pri: TicketPriority) => {
      if (!t.trim()) return;
      setSaving(true);
      try {
        const current = ticketRef.current;
        if (!current) {
          const res = await supportService.create({ title: t, description: d, ticket_type: ty, priority: pri });
          updateTicket(res.data);
        } else {
          const res = await supportService.update(current.id, { title: t, description: d, ticket_type: ty, priority: pri });
          updateTicket(res.data);
        }
        qc.invalidateQueries({ queryKey: ['support-tickets'] });
      } catch {
        // silencioso en auto-guardado
      } finally {
        setSaving(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc],
  );

  const triggerAutoSave = useCallback(
    (t: string, d: string, ty: TicketType, pri: TicketPriority) => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => autoSave(t, d, ty, pri), 1500);
    },
    [autoSave],
  );

  const handleTitle    = (v: string) => { setTitle(v); triggerAutoSave(v, description, ticketType, priority); };
  const handleDesc     = (v: string) => { setDescription(v); triggerAutoSave(title, v, ticketType, priority); };
  const handleType     = (v: TicketType) => { setTicketType(v); triggerAutoSave(title, description, v, priority); };
  const handlePriority = (v: TicketPriority) => { setPriority(v); triggerAutoSave(title, description, ticketType, v); };

  /** Sube un archivo; si no hay borrador todavía, lo crea primero */
  const uploadFile = async (file: File) => {
    if (!file) return;
    let current = ticketRef.current;

    // Si no hay borrador y hay título, crear uno ahora
    if (!current) {
      if (!title.trim()) {
        toast.error('Escribe un título antes de adjuntar archivos');
        return;
      }
      setSaving(true);
      try {
        const res = await supportService.create({ title, description, ticket_type: ticketType });
        updateTicket(res.data);
        current = res.data;
        qc.invalidateQueries({ queryKey: ['support-tickets'] });
      } catch {
        toast.error('No se pudo guardar el borrador');
        setSaving(false);
        return;
      } finally {
        setSaving(false);
      }
    }

    if ((current?.attachments.length ?? 0) >= 5) {
      toast.error('Máximo 5 archivos por ticket');
      return;
    }

    setUploading(true);
    try {
      await supportService.uploadAttachment(current!.id, file);
      const res = await supportService.get(current!.id);
      updateTicket(res.data);
      qc.invalidateQueries({ queryKey: ['support-tickets'] });
      toast.success(`"${file.name}" adjuntado`);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? 'Error al subir archivo';
      toast.error(msg);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) uploadFile(file);
  };

  const removeAttachment = async (attId: number) => {
    if (!ticket) return;
    try {
      await supportService.deleteAttachment(ticket.id, attId);
      const res = await supportService.get(ticket.id);
      updateTicket(res.data);
      qc.invalidateQueries({ queryKey: ['support-tickets'] });
    } catch {
      toast.error('No se pudo eliminar el adjunto');
    }
  };

  const attachments = ticket?.attachments ?? [];
  const canAttach = attachments.length < 5;

  return (
    <div className="space-y-4">
      {/* Tipo y prioridad en la misma fila */}
      <div className="flex flex-wrap gap-6">
        <div>
          <label className="label-text">Tipo de solicitud</label>
          <div className="mt-1 flex gap-2 flex-wrap">
            {(['error', 'mejora', 'pregunta'] as TicketType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => handleType(t)}
                className={clsx(
                  'rounded-full px-3 py-1 text-sm font-medium border transition-colors',
                  ticketType === t
                    ? 'border-transparent ' + TYPE_COLOR[t]
                    : 'border-slate-200 text-slate-600 hover:border-slate-300',
                )}
              >
                {TYPE_LABEL[t]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="label-text">Prioridad</label>
          <div className="mt-1 flex gap-2 flex-wrap">
            {(['normal', 'media', 'alta', 'urgente'] as TicketPriority[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => handlePriority(p)}
                className={clsx(
                  'rounded-full px-3 py-1 text-sm font-medium border transition-colors',
                  priority === p
                    ? 'border-transparent ' + PRIORITY_COLOR[p]
                    : 'border-slate-200 text-slate-600 hover:border-slate-300',
                )}
              >
                {PRIORITY_LABEL[p]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Título */}
      <div>
        <label className="label-text">
          Título <span className="text-danger-500">*</span>
        </label>
        <input
          className="input mt-1 w-full"
          placeholder="Describe el problema o mejora en pocas palabras"
          value={title}
          onChange={(e) => handleTitle(e.target.value)}
          maxLength={200}
        />
      </div>

      {/* Descripción */}
      <div>
        <label className="label-text">Descripción detallada</label>
        <textarea
          className="input mt-1 w-full resize-none"
          rows={4}
          placeholder="Explica qué pasó, qué pasos seguiste, qué esperabas que pasara…"
          value={description}
          onChange={(e) => handleDesc(e.target.value)}
        />
      </div>

      {/* ---- Zona de adjuntos (siempre visible) ---- */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="label-text">
            Archivos adjuntos
            <span className="ml-1 text-muted font-normal">
              ({attachments.length}/5)
            </span>
          </label>
          {canAttach && (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="btn-ghost text-xs flex items-center gap-1"
            >
              <Paperclip className="h-3.5 w-3.5" />
              {uploading ? 'Subiendo…' : 'Seleccionar archivo'}
            </button>
          )}
        </div>

        <input
          ref={fileRef}
          type="file"
          className="hidden"
          accept={ACCEPT_FILES}
          onChange={handleFileInput}
        />

        {/* Lista de adjuntos ya subidos */}
        {attachments.length > 0 && (
          <ul className="mb-3 space-y-1.5">
            {attachments.map((a) => {
              const { Icon, color, bg } = fileIcon(a.mime_type);
              return (
                <li
                  key={a.id}
                  className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <div className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded', bg)}>
                    <Icon className={clsx('h-4 w-4', color)} aria-hidden />
                  </div>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => ticket && supportService.downloadAttachment(ticket.id, a.id, a.original_name, a.mime_type.startsWith('image/'))}
                      className="block truncate text-sm font-medium text-ink hover:underline text-left w-full"
                    >
                      {a.original_name}
                    </button>
                    <span className="text-xs text-muted">{formatBytes(a.file_size)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeAttachment(a.id)}
                    className="shrink-0 text-muted hover:text-danger-600 transition-colors"
                    aria-label="Eliminar adjunto"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {/* Zona de arrastrar y soltar */}
        {canAttach && (
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => fileRef.current?.click()}
            className={clsx(
              'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors',
              dragOver
                ? 'border-primary-400 bg-primary-50'
                : 'border-slate-200 bg-slate-50 hover:border-slate-300 hover:bg-slate-100',
              uploading && 'pointer-events-none opacity-60',
            )}
          >
            <Upload className={clsx('h-7 w-7', dragOver ? 'text-primary-500' : 'text-muted')} aria-hidden />
            <div>
              <p className="text-sm font-medium text-ink">
                {uploading ? 'Subiendo archivo…' : 'Arrastra aquí o haz clic para adjuntar'}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Fotos · Capturas · Videos · PDF · Word · Excel — máx. 5 archivos
              </p>
            </div>
          </div>
        )}

        {!canAttach && (
          <p className="text-xs text-muted text-center pt-1">Límite de 5 archivos alcanzado.</p>
        )}
      </div>

      {/* Estado del borrador + botones de acción */}
      <div className="flex flex-col gap-3 pt-1 border-t border-slate-100">
        {/* Indicador de guardado */}
        <div className="text-xs">
          {saving && <span className="text-muted">Guardando borrador…</span>}
          {!saving && ticket && (
            <span className="text-success-600 font-medium">✓ Borrador guardado — {ticket.ticket_number}</span>
          )}
          {!saving && !ticket && title.trim() && (
            <span className="text-muted italic">Se guardará automáticamente…</span>
          )}
        </div>

        {/* Botones */}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between sm:items-center">
          {onCancel && (
            <button type="button" onClick={onCancel} className="btn-ghost text-sm">
              Cancelar
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              if (!title.trim()) { toast.error('Escribe un título para el reporte'); return; }
              setSubmitting(true);
              try {
                // Si no hay borrador todavía, guardarlo primero
                let current = ticketRef.current;
                if (!current) {
                  const res = await supportService.create({ title, description, ticket_type: ticketType });
                  updateTicket(res.data);
                  current = res.data;
                }
                // Enviar
                const res2 = await supportService.submit(current.id);
                toast.success('Reporte enviado al administrador');
                onSubmitted?.(res2.data);
              } catch (err: unknown) {
                const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? 'No se pudo enviar';
                toast.error(msg);
              } finally {
                setSubmitting(false);
              }
            }}
            disabled={submitting || saving || !title.trim()}
            className="btn-primary flex items-center justify-center gap-2 sm:min-w-[200px]"
          >
            <Send className="h-4 w-4" />
            {submitting ? 'Enviando…' : 'Enviar al administrador'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vista de detalle de un ticket (usuario o admin)
// ---------------------------------------------------------------------------

/** Tarjeta de adjunto autenticado (descarga via API) */
function AttachmentCard({ ticketId, att }: { ticketId: number; att: import('@/types/support').SupportAttachment }) {
  const isImage = att.mime_type.startsWith('image/');
  const isPurged = !!att.purged_at;
  if (isPurged) return null;
  return (
    <div className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2 py-1.5">
      <div className={clsx('flex h-7 w-7 shrink-0 items-center justify-center rounded', fileIcon(att.mime_type).bg)}>
        {(() => { const { Icon, color } = fileIcon(att.mime_type); return <Icon className={clsx('h-3.5 w-3.5', color)} />; })()}
      </div>
      <span className="min-w-0 flex-1 truncate text-xs text-ink">{att.original_name}</span>
      <div className="flex gap-2 shrink-0">
        {isImage && (
          <button type="button" onClick={() => supportService.downloadAttachment(ticketId, att.id, att.original_name, true)}
            className="text-xs text-accent-600 hover:underline">Ver</button>
        )}
        <button type="button" onClick={() => supportService.downloadAttachment(ticketId, att.id, att.original_name, false)}
          className="text-xs text-accent-600 hover:underline flex items-center gap-0.5">
          <Download className="h-3 w-3" /> Descargar
        </button>
      </div>
    </div>
  );
}

function TicketView({
  ticket,
  isAdmin,
  onBack,
  onUpdated,
}: {
  ticket: TicketDetail;
  isAdmin: boolean;
  onBack: () => void;
  onUpdated: (t: TicketDetail) => void;
}) {
  const qc = useQueryClient();
  const [msgContent, setMsgContent] = useState('');
  const [msgFiles, setMsgFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [resolveText, setResolveText] = useState('');
  const [resolving, setResolving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const msgFileRef = useRef<HTMLInputElement>(null);

  const canInteract = ticket.status === 'enviado' || ticket.status === 'en_revision';

  const handleMarkInReview = async () => {
    setReviewing(true);
    try {
      const res = await supportService.markInReview(ticket.id);
      onUpdated(res.data);
      qc.invalidateQueries({ queryKey: ['support-tickets'] });
    } catch { toast.error('No se pudo cambiar el estado'); }
    finally { setReviewing(false); }
  };

  const handleSendMessage = async () => {
    if (!msgContent.trim()) return;
    setSending(true);
    try {
      const res = await supportService.sendMessage(ticket.id, msgContent.trim(), msgFiles);
      onUpdated(res.data);
      qc.invalidateQueries({ queryKey: ['support-tickets'] });
      setMsgContent('');
      setMsgFiles([]);
    } catch { toast.error('No se pudo enviar el mensaje'); }
    finally { setSending(false); }
  };

  const handleResolve = async () => {
    setResolving(true);
    try {
      const res = await supportService.respond(ticket.id, resolveText.trim() || null);
      onUpdated(res.data);
      qc.invalidateQueries({ queryKey: ['support-tickets'] });
      toast.success('Ticket resuelto');
      setResolveText('');
    } catch { toast.error('No se pudo resolver el ticket'); }
    finally { setResolving(false); }
  };

  // Adjuntos del ticket sin mensaje (subidos por el usuario al crear)
  const ticketAttachments = ticket.attachments.filter((a) => !a.message_id);

  return (
    <div className="space-y-5">
      {/* Cabecera */}
      <div>
        <button onClick={onBack} className="text-sm text-accent-600 hover:underline mb-2 flex items-center gap-1">
          ← Volver a la lista
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted font-mono">{ticket.ticket_number}</span>
          <span className={clsx('rounded-full px-2 py-0.5 text-xs font-semibold', TYPE_COLOR[ticket.ticket_type])}>
            {TYPE_LABEL[ticket.ticket_type]}
          </span>
          <StatusBadge status={ticket.status} />
        </div>
        <h2 className="mt-1 text-lg font-semibold text-ink">{ticket.title}</h2>
        <p className="text-xs text-muted">
          {isAdmin ? `${ticket.created_by_name} · ${ROLE_LABEL[ticket.created_by_role] ?? ticket.created_by_role} · ` : ''}
          {formatDate(ticket.created_at)}
        </p>
      </div>

      {/* Descripción inicial + adjuntos del ticket */}
      {(ticket.description || ticketAttachments.length > 0) && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 space-y-3">
          {ticket.description && (
            <p className="text-sm text-ink whitespace-pre-wrap">{softenCaps(ticket.description)}</p>
          )}
          {ticketAttachments.length > 0 && (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {ticketAttachments.map((a) => <AttachmentCard key={a.id} ticketId={ticket.id} att={a} />)}
            </div>
          )}
        </div>
      )}

      {/* Hilo de mensajes */}
      {ticket.messages.length > 0 && (
        <div className="space-y-3">
          {ticket.messages.map((m) => (
            <div key={m.id} className={clsx('flex gap-3', m.is_admin ? 'flex-row-reverse' : 'flex-row')}>
              <div className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                m.is_admin ? 'bg-brand text-white' : 'bg-slate-200 text-slate-600')}>
                {m.is_admin ? 'AS' : <UserIcon className="h-4 w-4" />}
              </div>
              <div className={clsx('max-w-[80%] space-y-1.5', m.is_admin ? 'items-end' : 'items-start')}>
                <div className={clsx('rounded-2xl px-4 py-2.5 text-sm',
                  m.is_admin
                    ? 'bg-brand text-white rounded-tr-sm'
                    : 'bg-white border border-slate-200 text-ink rounded-tl-sm')}>
                  <p className="whitespace-pre-wrap">{m.content}</p>
                </div>
                {m.attachments.length > 0 && (
                  <div className="grid gap-1 w-full">
                    {m.attachments.map((a) => <AttachmentCard key={a.id} ticketId={ticket.id} att={a} />)}
                  </div>
                )}
                <p className={clsx('text-xs text-muted', m.is_admin ? 'text-right' : 'text-left')}>
                  {m.sender_name} · {formatDate(m.created_at)}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Ticket resuelto */}
      {ticket.status === 'resuelto' && ticket.admin_response && (
        <div className="rounded-lg border border-success-200 bg-success-50 px-4 py-3">
          <div className="flex items-center gap-2 mb-1">
            <CheckCircle2 className="h-4 w-4 text-success-600" />
            <p className="text-sm font-semibold text-success-700">
              Resuelto · {formatDate(ticket.responded_at)}
            </p>
          </div>
          <p className="text-sm text-ink whitespace-pre-wrap">{ticket.admin_response}</p>
        </div>
      )}

      {/* Panel de respuesta — disponible para admin Y usuario mientras está activo */}
      {canInteract && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          {/* Acciones rápidas del admin */}
          {isAdmin && ticket.status === 'enviado' && (
            <div className="flex gap-2">
              <button onClick={handleMarkInReview} disabled={reviewing} className="btn-secondary text-xs">
                {reviewing ? 'Procesando…' : 'Marcar en revisión'}
              </button>
            </div>
          )}

          {/* Área de mensaje */}
          <div>
            <label className="label-text mb-1 block">
              {isAdmin ? 'Mensaje al usuario' : 'Responder'}
            </label>
            <textarea
              className="input w-full resize-none"
              rows={3}
              placeholder="Escribe tu mensaje…"
              value={msgContent}
              onChange={(e) => setMsgContent(e.target.value)}
            />
          </div>

          {/* Adjuntos del mensaje */}
          <div>
            <input ref={msgFileRef} type="file" className="hidden" multiple
              accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx"
              onChange={(e) => setMsgFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])])} />
            {msgFiles.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {msgFiles.map((f, i) => (
                  <span key={i} className="flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-ink">
                    <Paperclip className="h-3 w-3" />{f.name}
                    <button type="button" onClick={() => setMsgFiles((p) => p.filter((_, j) => j !== i))} className="text-muted hover:text-danger-600 ml-0.5"><X className="h-3 w-3" /></button>
                  </span>
                ))}
              </div>
            )}
            <button type="button" onClick={() => msgFileRef.current?.click()}
              className="btn-ghost text-xs flex items-center gap-1 text-muted">
              <Paperclip className="h-3.5 w-3.5" /> Adjuntar archivo (evidencia)
            </button>
          </div>

          {/* Botones de acción */}
          <div className="flex flex-wrap gap-2 justify-between">
            <button
              type="button"
              onClick={handleSendMessage}
              disabled={!msgContent.trim() || sending}
              className="btn-secondary text-sm flex items-center gap-2"
            >
              <Send className="h-4 w-4" />
              {sending ? 'Enviando…' : 'Enviar mensaje'}
            </button>

            {/* Solo admin puede resolver */}
            {isAdmin && (
              <div className="flex gap-2 items-center">
                <input
                  className="input text-sm w-56"
                  placeholder="Nota de resolución (opcional)"
                  value={resolveText}
                  onChange={(e) => setResolveText(e.target.value)}
                />
                <button
                  type="button"
                  onClick={handleResolve}
                  disabled={resolving}
                  className="btn-primary text-sm flex items-center gap-2 whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {resolving ? 'Resolviendo…' : 'Marcar resuelto'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {ticket.status === 'archivado' && (
        <p className="text-sm text-muted text-center">Archivado el {formatDate(ticket.archived_at)}.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Página principal
// ---------------------------------------------------------------------------

export default function SoportePage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const qc = useQueryClient();

  const [view, setView] = useState<'list' | 'new' | 'detail'>('list');
  const [selectedTicket, setSelectedTicket] = useState<TicketDetail | null>(null);
  const [filterStatus, setFilterStatus] = useState<TicketStatus | 'todos'>('todos');

  const { data: tickets, isLoading } = useQuery({
    queryKey: ['support-tickets'],
    queryFn: async () => (await supportService.list()).data,
    refetchInterval: 60_000,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => supportService.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['support-tickets'] });
      setView('list');
      setSelectedTicket(null);
      toast.success('Borrador eliminado');
    },
    onError: () => toast.error('No se pudo eliminar el borrador'),
  });


  const handleSelectTicket = async (t: TicketSummary) => {
    try {
      const res = await supportService.get(t.id);
      setSelectedTicket(res.data);
      setView('detail');
    } catch {
      toast.error('No se pudo cargar el ticket');
    }
  };

  const handleNewTicket = () => {
    setSelectedTicket(null);
    setView('new');
  };

  const [search, setSearch] = useState('');

  // Contadores por estado
  const countByStatus = (tickets ?? []).reduce<Record<string, number>>((acc, t) => {
    acc[t.status] = (acc[t.status] ?? 0) + 1;
    return acc;
  }, {});

  const byStatus = (status: TicketStatus) =>
    (tickets ?? []).filter((t) =>
      t.status === status &&
      (filterStatus === 'todos' || t.status === filterStatus) &&
      (!search || t.title.toLowerCase().includes(search.toLowerCase()) || t.ticket_number.toLowerCase().includes(search.toLowerCase()))
    );

  if (isLoading && !tickets) return <PageSkeleton label="Cargando soporte…" />;

  // Vista de detalle
  if (view === 'detail' && selectedTicket) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold tracking-tight text-ink">Soporte y mejoras</h1>
          {selectedTicket.status === 'borrador' && (
            <button
              onClick={() => deleteMutation.mutate(selectedTicket.id)}
              className="btn-ghost text-danger-600 text-sm flex items-center gap-1"
              disabled={deleteMutation.isPending}
            >
              <Trash2 className="h-4 w-4" /> Eliminar borrador
            </button>
          )}
        </div>
        <div className="card p-5">
          {selectedTicket.status === 'borrador' ? (
            <DraftForm
              existing={selectedTicket}
              onSaved={(t) => setSelectedTicket(t)}
              onSubmitted={(t) => { setSelectedTicket(t); qc.invalidateQueries({ queryKey: ['support-tickets'] }); }}
              onCancel={() => { setView('list'); setSelectedTicket(null); }}
            />
          ) : (
            <TicketView
              ticket={selectedTicket}
              isAdmin={isAdmin}
              onBack={() => { setView('list'); setSelectedTicket(null); }}
              onUpdated={(t) => setSelectedTicket(t)}
            />
          )}
        </div>
      </div>
    );
  }

  // Vista de nuevo ticket
  if (view === 'new') {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Nuevo reporte</h1>
        <div className="card p-5">
          <DraftForm
            existing={null}
            onSaved={(t) => setSelectedTicket(t)}
            onSubmitted={(t) => {
              setSelectedTicket(t);
              setView('detail');
              qc.invalidateQueries({ queryKey: ['support-tickets'] });
            }}
            onCancel={() => { setView('list'); setSelectedTicket(null); }}
          />
        </div>
        {selectedTicket && (
          <p className="text-xs text-muted text-center">
            Puedes salir y volver — el borrador <strong>{selectedTicket.ticket_number}</strong> se conservará.
          </p>
        )}
      </div>
    );
  }

  // ── Kanban card ─────────────────────────────────────────────────────────────
  const KanbanCard = ({ t }: { t: TicketSummary }) => (
    <button
      onClick={() => handleSelectTicket(t)}
      className="w-full text-left rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:shadow-md hover:border-accent-300 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/50 space-y-2"
    >
      {/* Número + fecha */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-muted">{t.ticket_number}</span>
        <span className="text-[10px] text-muted">{new Date(t.created_at).toLocaleDateString('es-CO', { day: '2-digit', month: 'short' })}</span>
      </div>
      {/* Prioridad (si no es normal) + tipo */}
      <div className="flex flex-wrap items-center gap-1">
        {t.priority && t.priority !== 'normal' && (
          <span className={clsx('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide', PRIORITY_COLOR[t.priority as TicketPriority])}>
            {PRIORITY_LABEL[t.priority as TicketPriority]}
          </span>
        )}
        <span className={clsx('rounded-full px-2 py-0.5 text-[10px] font-semibold', TYPE_COLOR[t.ticket_type])}>
          {TYPE_LABEL[t.ticket_type]}
        </span>
        {t.has_response && t.status !== 'resuelto' && (
          <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
            Nuevo msg
          </span>
        )}
      </div>
      {/* Título */}
      <p className="text-sm font-semibold text-ink line-clamp-2 leading-snug">{softenCaps(t.title)}</p>
      {/* Usuario + adjuntos */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[10px] text-muted truncate">{isAdmin ? t.created_by_name : ''}</span>
        {t.attachment_count > 0 && (
          <span className="flex items-center gap-0.5 text-[10px] text-muted">
            <Paperclip className="h-3 w-3" />{t.attachment_count}
          </span>
        )}
      </div>
    </button>
  );

  const COLUMNS: { status: TicketStatus; label: string; color: string }[] = [
    { status: 'borrador',    label: 'Borrador',    color: 'border-t-slate-400' },
    { status: 'enviado',     label: 'Enviado',     color: 'border-t-amber-400' },
    { status: 'en_revision', label: 'En revisión', color: 'border-t-blue-400'  },
    { status: 'resuelto',    label: 'Resuelto',    color: 'border-t-success-500' },
    { status: 'archivado',   label: 'Archivado',   color: 'border-t-slate-300'  },
  ];

  // Vista de lista — kanban
  return (
    <div className="space-y-5">
      {/* Encabezado */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Soporte y mejoras</h1>
          <p className="mt-0.5 text-sm text-muted">
            {isAdmin ? 'Revisa y responde los reportes del equipo.' : 'Reporta un fallo o solicita una mejora.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isAdmin && (
            <button onClick={handleNewTicket} className="btn-primary flex items-center gap-2 shrink-0">
              <Plus className="h-4 w-4" /> Nuevo reporte
            </button>
          )}
          {isAdmin && <PurgeButton />}
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: isAdmin ? 'Enviados' : 'Mis tickets', value: isAdmin ? (countByStatus['enviado'] ?? 0) : (tickets?.length ?? 0), color: 'text-amber-600' },
          { label: 'En revisión', value: countByStatus['en_revision'] ?? 0, color: 'text-blue-600' },
          { label: 'Resueltos',   value: countByStatus['resuelto']    ?? 0, color: 'text-success-600' },
          { label: 'Archivados',  value: countByStatus['archivado']   ?? 0, color: 'text-slate-500' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <p className="text-xs text-muted uppercase tracking-wide">{kpi.label}</p>
            <p className={clsx('text-2xl font-bold mt-0.5', kpi.color)}>{kpi.value}</p>
          </div>
        ))}
      </div>

      {/* Barra de búsqueda + filtro */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-48">
          <input
            className="input w-full pl-8 text-sm"
            placeholder="Buscar por título o número…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <MessageSquare className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        </div>
        <div className="flex gap-1 flex-wrap">
          {(['todos', 'borrador', 'enviado', 'en_revision', 'resuelto', 'archivado'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setFilterStatus(s)}
              className={clsx(
                'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                filterStatus === s ? 'bg-brand text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
              )}
            >
              {s === 'todos' ? 'Todos' : STATUS_LABEL[s as TicketStatus]}
            </button>
          ))}
        </div>
      </div>

      {/* Tablero kanban */}
      <div className="flex gap-3 overflow-x-auto pb-4">
        {COLUMNS.map(({ status, label, color }) => {
          const col = byStatus(status);
          const show = isAdmin ? status !== 'borrador' : true;
          if (!show) return null;
          return (
            <div key={status} className={clsx('flex-shrink-0 w-64 rounded-xl border border-t-4 border-slate-200 bg-slate-50', color)}>
              {/* Cabecera columna */}
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">{label}</span>
                <span className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700">{col.length}</span>
              </div>
              {/* Tarjetas */}
              <div className="space-y-2 p-2 max-h-[70vh] overflow-y-auto">
                {col.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted">—</p>
                ) : (
                  col.map((t) => <KanbanCard key={t.id} t={t} />)
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Botón de purga (solo admin)
// ---------------------------------------------------------------------------

function PurgeButton() {
  const [open, setOpen] = useState(false);
  const [dias, setDias] = useState(90);
  const [loading, setLoading] = useState(false);

  const handlePurge = async () => {
    setLoading(true);
    try {
      const res = await supportService.purge(dias);
      const d = res.data as { tickets_archivados: number; archivos_borrados: number };
      toast.success(`Purgados ${d.archivos_borrados} archivos de ${d.tickets_archivados} tickets`);
      setOpen(false);
    } catch {
      toast.error('Error al purgar');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-ghost text-sm flex items-center gap-1 text-muted">
        <Archive className="h-4 w-4" /> Purgar archivos antiguos
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="card w-full max-w-sm p-5 space-y-4">
            <h3 className="font-semibold text-ink">Purgar archivos adjuntos</h3>
            <p className="text-sm text-muted">
              Borra los archivos físicos (imágenes, videos) de tickets resueltos hace más de N días.
              El texto del ticket se conserva.
            </p>
            <div>
              <label className="label-text">Días desde resolución</label>
              <input
                type="number"
                className="input mt-1 w-full"
                value={dias}
                min={30}
                onChange={(e) => setDias(Number(e.target.value))}
              />
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setOpen(false)} className="btn-ghost text-sm">Cancelar</button>
              <button onClick={handlePurge} disabled={loading} className="btn-danger text-sm">
                {loading ? 'Purgando…' : 'Purgar ahora'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

