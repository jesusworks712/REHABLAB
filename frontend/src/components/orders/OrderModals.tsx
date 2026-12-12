import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';

import IncidentTypeFields from '@/components/suppliers/IncidentTypeFields';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useWarehouses } from '@/hooks/useProducts';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import { todayBogota } from '@/lib/format';
import { INCIDENT_SEVERITY } from '@/lib/purchasing';
import type { IncidentCategory, IncidentSeverity, OrderDetail, ReceiveInput } from '@/types';

// --- Motivo (rechazar / cancelar) ----------------------------------------------------------------

interface ReasonModalProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

export function ReasonModal({ open, title, description, confirmLabel, danger, busy, onClose, onConfirm }: ReasonModalProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) {
      setReason('');
      setError('');
    }
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) {
      setError('Escribe el motivo (mínimo 5 caracteres)');
      return;
    }
    onConfirm(reason.trim());
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Volver
          </button>
          <button type="submit" form="reason-form" className={danger ? 'btn-danger' : 'btn-primary'} disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} {confirmLabel}
          </button>
        </>
      }
    >
      <form id="reason-form" onSubmit={submit} noValidate>
        <FormField label="Motivo" required multiline value={reason} onChange={(v) => { setReason(v); setError(''); }} error={error} />
      </form>
    </Modal>
  );
}

// --- Recepción -----------------------------------------------------------------------------------

interface Row {
  item_id: number;
  quantity: string;
  lot_number: string;
  expiry_date: string;
  /** '' = la bodega de la recepción */
  warehouse: string;
  /** temperatura de llegada (°C) */
  temperature: string;
}

interface ReceiveModalProps {
  open: boolean;
  order: OrderDetail;
  busy: boolean;
  onClose: () => void;
  onConfirm: (data: ReceiveInput) => void;
}

/** Por cada ítem pendiente: cantidad recibida, número de lote y vencimiento (cada línea crea un lote). */
export function ReceiveModal({ open, order, busy, onClose, onConfirm }: ReceiveModalProps) {
  const warehouses = useWarehouses();
  const pending = order.items.filter((i) => i.pending > 0);
  const [rows, setRows] = useState<Row[]>([]);
  const [warehouse, setWarehouse] = useState('');
  const [invoice, setInvoice] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  // ¿El pedido presenta incidentes? → se registra con la recepción, asociado al pedido
  const [hasIncident, setHasIncident] = useState<'si' | 'no' | ''>('');
  const [incCategory, setIncCategory] = useState<IncidentCategory | ''>('');
  const [incTypeId, setIncTypeId] = useState('');
  const [incSeverity, setIncSeverity] = useState<IncidentSeverity>('media');
  const [incDescription, setIncDescription] = useState('');
  const [incEvidence, setIncEvidence] = useState('');

  useEffect(() => {
    if (open) {
      setRows(pending.map((i) => ({ item_id: i.id, quantity: String(i.pending), lot_number: '', expiry_date: '', warehouse: '', temperature: '' })));
      setInvoice('');
      setErrors({});
      setHasIncident('');
      setIncCategory('');
      setIncTypeId('');
      setIncSeverity('media');
      setIncDescription('');
      setIncEvidence('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!warehouse && warehouses.data?.length) setWarehouse(String(warehouses.data[0].id));
  }, [warehouses.data, warehouse]);

  const set = (itemId: number, field: keyof Row, value: string) => {
    setRows((rs) => rs.map((r) => (r.item_id === itemId ? { ...r, [field]: value } : r)));
    setErrors((e) => ({ ...e, [`${field}${itemId}`]: '', general: '' }));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const today = todayBogota();
    const lines = [];
    for (const r of rows) {
      const q = parseDecimal(r.quantity);
      if (q === null || q === 0) continue; // no llegó
      const item = pending.find((i) => i.id === r.item_id)!;
      if (Number.isNaN(q) || q < 0) errs[`quantity${r.item_id}`] = 'Cantidad inválida';
      else if (q > item.pending + 1e-6) errs[`quantity${r.item_id}`] = `Máximo ${item.pending.toLocaleString('es-CO')}`;
      if (!r.lot_number.trim()) errs[`lot_number${r.item_id}`] = 'Número de lote';
      if (!r.expiry_date) errs[`expiry_date${r.item_id}`] = 'Vencimiento';
      else if (r.expiry_date <= today) errs[`expiry_date${r.item_id}`] = 'Ya vencido';
      const t = r.temperature.trim() ? parseDecimal(r.temperature) : null;
      if (t !== null && (Number.isNaN(t) || t < -90 || t > 60)) errs[`temperature${r.item_id}`] = 'Entre −90 y 60 °C';
      lines.push({
        item_id: r.item_id,
        quantity: q,
        lot_number: r.lot_number.trim(),
        expiry_date: r.expiry_date,
        warehouse_id: r.warehouse ? Number(r.warehouse) : null,
        arrival_temperature: t,
      });
    }
    if (!warehouse) errs.warehouse = 'Elige la bodega';
    if (lines.length === 0) errs.general = 'Indica la cantidad recibida de al menos un producto';
    if (!hasIncident) errs.hasIncident = 'Indica si el pedido presenta incidentes';
    if (hasIncident === 'si') {
      if (!incCategory) errs.incCategory = 'Elige Oportunidad o Calidad';
      if (!incTypeId) errs.incType = 'Elige el sub criterio del incidente';
      if (incDescription.trim().length < 5) errs.incDescription = 'Describe el problema (mínimo 5 caracteres)';
    }
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    onConfirm({
      lines,
      warehouse_id: Number(warehouse),
      invoice_number: invoice.trim() || null,
      notes: null,
      incident:
        hasIncident === 'si'
          ? { incident_type_id: Number(incTypeId), severity: incSeverity, description: incDescription.trim(), evidence: emptyToNull(incEvidence) }
          : null,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      size="lg"
      title={`Registrar recepción · ${order.order_number}`}
      description="Cada producto recibido crea un lote nuevo con su vencimiento y la entrada al inventario. Deja en 0 lo que no llegó."
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" form="receive-form" className="btn-primary" disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Registrar recepción
          </button>
        </>
      }
    >
      <form id="receive-form" onSubmit={submit} noValidate className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Bodega o nevera"
            hint="Por defecto para todas las líneas; un refrigerado puede ir directo a su nevera"
            required
            value={warehouse}
            onChange={setWarehouse}
            options={(warehouses.data ?? []).map((w) => ({ value: w.id, label: w.name }))}
            error={errors.warehouse}
          />
          <FormField label="Número de factura" value={invoice} onChange={setInvoice} />
        </div>
        {errors.general && <p className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{errors.general}</p>}
        <ul className="space-y-3">
          {pending.map((item) => {
            const r = rows.find((x) => x.item_id === item.id);
            if (!r) return null;
            return (
              <li key={item.id} className="rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-medium text-slate-900">{item.product_name}</p>
                <p className="mb-2 text-xs text-slate-500">
                  Pedido {item.quantity.toLocaleString('es-CO')} {item.unit ?? ''} · recibido {item.quantity_received.toLocaleString('es-CO')} · pendiente{' '}
                  {item.pending.toLocaleString('es-CO')}
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <FormField
                    label={`Cantidad recibida${item.unit ? ` (${item.unit})` : ''}`}
                    inputMode="decimal"
                    value={r.quantity}
                    onChange={(v) => set(item.id, 'quantity', v)}
                    error={errors[`quantity${item.id}`]}
                  />
                  <FormField label="Número de lote" value={r.lot_number} onChange={(v) => set(item.id, 'lot_number', v)} error={errors[`lot_number${item.id}`]} />
                  <FormField
                    label="Vencimiento del lote"
                    type="date"
                    min={todayBogota()}
                    value={r.expiry_date}
                    onChange={(v) => set(item.id, 'expiry_date', v)}
                    error={errors[`expiry_date${item.id}`]}
                  />
                  <SelectField
                    label="Guardar en"
                    value={r.warehouse}
                    onChange={(v) => set(item.id, 'warehouse', v)}
                    placeholder={`La de arriba (${warehouses.data?.find((w) => String(w.id) === warehouse)?.name ?? '—'})`}
                    options={(warehouses.data ?? []).map((w) => ({ value: w.id, label: w.name }))}
                  />
                  <FormField
                    label="Temperatura de llegada (°C)"
                    inputMode="decimal"
                    value={r.temperature}
                    onChange={(v) => set(item.id, 'temperature', v)}
                    error={errors[`temperature${item.id}`]}
                    hint="Refrigerados: termómetro 6 minutos"
                  />
                </div>
              </li>
            );
          })}
        </ul>
        <fieldset className="rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-sm font-medium text-slate-900">
            ¿El pedido presenta incidentes? <span className="text-danger-600">*</span>
          </legend>
          <div className="flex gap-4 text-sm">
            {(['no', 'si'] as const).map((v) => (
              <label key={v} className="inline-flex items-center gap-2">
                <input
                  type="radio"
                  name="has-incident"
                  value={v}
                  checked={hasIncident === v}
                  onChange={() => {
                    setHasIncident(v);
                    setErrors((e) => ({ ...e, hasIncident: '' }));
                  }}
                />
                {v === 'si' ? 'Sí' : 'No'}
              </label>
            ))}
          </div>
          {errors.hasIncident && <p className="mt-1 text-xs text-danger-600">{errors.hasIncident}</p>}
          {hasIncident === 'si' && (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <IncidentTypeFields
                category={incCategory}
                typeId={incTypeId}
                onCategoryChange={setIncCategory}
                onTypeChange={setIncTypeId}
                errors={{ category: errors.incCategory, type: errors.incType }}
                subCriterionClassName="sm:col-span-2"
              />
              <SelectField
                label="Severidad"
                required
                value={incSeverity}
                onChange={(v) => setIncSeverity(v as IncidentSeverity)}
                hint="Afecta la calificación del proveedor"
                options={(Object.keys(INCIDENT_SEVERITY) as IncidentSeverity[]).map((s) => ({ value: s, label: INCIDENT_SEVERITY[s].label }))}
              />
              <FormField
                label="Descripción del problema"
                required
                multiline
                className="sm:col-span-2"
                value={incDescription}
                onChange={setIncDescription}
                error={errors.incDescription}
                placeholder="Qué llegó mal, cantidades afectadas, cómo se detectó…"
              />
              <FormField label="Evidencia" multiline className="sm:col-span-3" value={incEvidence} onChange={setIncEvidence} placeholder="Remisión, registro de temperatura, fotos…" />
              <p className="text-xs text-slate-500 sm:col-span-3">El incidente queda asociado a {order.order_number} y se registra junto con la recepción.</p>
            </div>
          )}
        </fieldset>
        <p className="text-xs text-slate-500">
          El vencimiento del LOTE es distinto del vencimiento del registro INVIMA del producto. Si un producto llegó en dos lotes, registra uno ahora y el otro en una segunda recepción.
        </p>
      </form>
    </Modal>
  );
}
