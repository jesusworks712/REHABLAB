import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';

import Combobox from '@/components/ui/Combobox';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useProductOptions } from '@/hooks/useProducts';
import { useReportIncident, useResolveIncident, useSupplierProduct } from '@/hooks/usePurchasing';
import { getErrorMessage } from '@/lib/errors';
import { parseDecimal } from '@/lib/forms';
import { INCIDENT_SEVERITY, incidentTypeLabel } from '@/lib/purchasing';
import type { IncidentCategory, IncidentSeverity, SupplierIncident, SupplierProduct } from '@/types';

import IncidentTypeFields from './IncidentTypeFields';

// --- Registrar incidente -------------------------------------------------------------------------

interface IncidentModalProps {
  open: boolean;
  onClose: () => void;
  supplierId: number;
  supplierName: string;
  /** Pedidos del proveedor para relacionar (opcional) */
  orders?: { id: number; order_number: string }[];
  /** Si el incidente es sobre un lote (desde la ficha del producto) */
  lot?: { id: number; lot_number: string };
}

export function IncidentModal({ open, onClose, supplierId, supplierName, orders = [], lot }: IncidentModalProps) {
  const report = useReportIncident();
  const [category, setCategory] = useState<IncidentCategory | ''>('');
  const [typeId, setTypeId] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity | ''>('');
  const [description, setDescription] = useState('');
  const [orderId, setOrderId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setCategory('');
      setTypeId('');
      setSeverity('');
      setDescription('');
      setOrderId('');
      setErrors({});
    }
  }, [open, lot]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!category) errs.category = 'Elige Oportunidad o Calidad';
    if (!typeId) errs.type = 'Elige el sub criterio del incidente';
    if (!severity) errs.severity = 'Elige la severidad';
    if (description.trim().length < 5) errs.description = 'Describe qué pasó (mínimo 5 caracteres)';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      await report.mutateAsync({
        supplierId,
        data: {
          incident_type_id: Number(typeId),
          severity: severity as IncidentSeverity,
          description: description.trim(),
          order_id: orderId ? Number(orderId) : null,
          lot_id: lot?.id ?? null,
        },
      });
      toast.success('Incidente registrado');
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo registrar el incidente'));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={report.isPending}
      title="Registrar incidente"
      description={`${supplierName}${lot ? ` · lote ${lot.lot_number}` : ''}`}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={report.isPending}>
            Cancelar
          </button>
          <button type="submit" form="incident-form" className="btn-primary" disabled={report.isPending}>
            {report.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Registrar
          </button>
        </>
      }
    >
      <form id="incident-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <IncidentTypeFields
          category={category}
          typeId={typeId}
          onCategoryChange={setCategory}
          onTypeChange={setTypeId}
          errors={{ category: errors.category, type: errors.type }}
          fieldClassName="sm:col-span-2"
        />
        <SelectField
          label="Severidad"
          required
          value={severity}
          onChange={(v) => setSeverity(v as IncidentSeverity)}
          placeholder="Selecciona…"
          error={errors.severity}
          options={(Object.keys(INCIDENT_SEVERITY) as IncidentSeverity[]).map((s) => ({ value: s, label: INCIDENT_SEVERITY[s].label }))}
        />
        <FormField
          label="Descripción"
          required
          multiline
          className="sm:col-span-2"
          value={description}
          onChange={setDescription}
          error={errors.description}
          placeholder="Qué pasó, cantidades afectadas, cómo se detectó…"
        />
        {orders.length > 0 && (
          <SelectField
            label="Pedido relacionado"
            className="sm:col-span-2"
            value={orderId}
            onChange={setOrderId}
            placeholder="Ninguno"
            options={orders.map((o) => ({ value: o.id, label: o.order_number }))}
          />
        )}
        <p className="text-xs text-slate-500 sm:col-span-2">Los incidentes bajan la calificación del proveedor durante 12 meses (la mitad si ya están resueltos).</p>
      </form>
    </Modal>
  );
}

// --- Resolver incidente --------------------------------------------------------------------------

export function ResolveIncidentModal({ incident, onClose }: { incident: SupplierIncident | null; onClose: () => void }) {
  const resolve = useResolveIncident(incident?.supplier_id ?? 0);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setText('');
    setError('');
  }, [incident]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!incident) return;
    if (text.trim().length < 3) {
      setError('Escribe cómo se resolvió');
      return;
    }
    try {
      await resolve.mutateAsync({ incidentId: incident.id, resolution: text.trim() });
      toast.success('Incidente resuelto');
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, 'No se pudo guardar la resolución'));
    }
  };

  return (
    <Modal
      open={!!incident}
      onClose={onClose}
      busy={resolve.isPending}
      title="Resolver incidente"
      description={incident ? `${incidentTypeLabel(incident)} · ${incident.description.slice(0, 90)}` : undefined}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={resolve.isPending}>
            Cancelar
          </button>
          <button type="submit" form="resolve-form" className="btn-primary" disabled={resolve.isPending}>
            {resolve.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Marcar como resuelto
          </button>
        </>
      }
    >
      <form id="resolve-form" onSubmit={submit} noValidate>
        <FormField label="Resolución" required multiline value={text} onChange={(v) => { setText(v); setError(''); }} error={error} placeholder="Ej.: el proveedor repuso las unidades sin costo" />
      </form>
    </Modal>
  );
}

// --- Producto del catálogo del proveedor ---------------------------------------------------------

interface CatalogModalProps {
  open: boolean;
  onClose: () => void;
  supplierId: number;
  /** Si se pasa, se edita ese producto (precio, plazo, referencia) */
  editing?: SupplierProduct | null;
  existingIds: number[];
}

export function SupplierProductModal({ open, onClose, supplierId, editing, existingIds }: CatalogModalProps) {
  const { add } = useSupplierProduct(supplierId);
  const products = useProductOptions();
  const [productId, setProductId] = useState<number | null>(null);
  const [price, setPrice] = useState('');
  const [lead, setLead] = useState('');
  const [sku, setSku] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setProductId(editing?.product_id ?? null);
      setPrice(editing?.unit_price != null ? String(editing.unit_price) : '');
      setLead(editing?.lead_time_days != null ? String(editing.lead_time_days) : '');
      setSku(editing?.supplier_sku ?? '');
      setErrors({});
    }
  }, [open, editing]);

  const options = useMemo(
    () =>
      (products.data ?? [])
        .filter((p) => p.id === editing?.product_id || !existingIds.includes(p.id))
        .map((p) => ({ value: p.id, label: p.name, detail: p.internal_code ?? undefined })),
    [products.data, existingIds, editing],
  );
  const selected = products.data?.find((p) => p.id === productId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const p = parseDecimal(price);
    const d = lead.trim() ? Number(lead) : null;
    if (!productId) errs.product = 'Elige un producto';
    if (p !== null && (Number.isNaN(p) || p <= 0)) errs.price = 'Precio mayor que cero';
    if (d !== null && (!Number.isInteger(d) || d < 0 || d > 365)) errs.lead = 'Entre 0 y 365 días';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      await add.mutateAsync({ product_id: productId as number, unit_price: p, lead_time_days: d, supplier_sku: sku.trim() || null, notes: null });
      toast.success(editing ? 'Producto actualizado' : 'Producto agregado al catálogo');
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, 'No se pudo guardar'));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={add.isPending}
      title={editing ? 'Editar producto del catálogo' : 'Agregar producto al catálogo'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={add.isPending}>
            Cancelar
          </button>
          <button type="submit" form="catalog-form" className="btn-primary" disabled={add.isPending}>
            {add.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Guardar
          </button>
        </>
      }
    >
      <form id="catalog-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          {editing ? (
            <p className="text-sm">
              <span className="font-medium text-slate-900">{editing.product_name}</span>
            </p>
          ) : (
            <Combobox label="Producto" required value={productId} onChange={setProductId} options={options} placeholder="Busca por nombre o código…" error={errors.product} />
          )}
        </div>
        <FormField
          label={`Precio unitario${selected?.unit ? ` (por ${selected.unit.abbreviation})` : ''}`}
          inputMode="decimal"
          value={price}
          onChange={setPrice}
          error={errors.price}
          hint="Último precio conocido, en la unidad de medida del producto"
        />
        <FormField label="Días de entrega" type="number" inputMode="numeric" min={0} value={lead} onChange={setLead} error={errors.lead} />
        <FormField label="Referencia del proveedor" className="sm:col-span-2" value={sku} onChange={setSku} />
      </form>
    </Modal>
  );
}
