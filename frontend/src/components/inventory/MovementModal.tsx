import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useCreateMovement } from '@/hooks/useInventory';
import { useLots } from '@/hooks/useLots';
import { useWarehouses } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import type { FieldErrors } from '@/lib/forms';
import { formatDate, formatNumber } from '@/lib/format';
import type { MovementInput, ProductDetail } from '@/types';

type Kind = 'salida' | 'ajuste_entrada' | 'ajuste_salida';

interface MovementModalProps {
  open: boolean;
  onClose: () => void;
  product: ProductDetail;
  /** Si el usuario puede hacer ajustes (coordinación/admin) */
  allowAdjustments: boolean;
}

const KIND_LABELS: Record<Kind, { title: string; help: string }> = {
  salida: {
    title: 'Salida (consumo)',
    help: 'El sistema descuenta automáticamente del lote que vence primero (FEFO).',
  },
  ajuste_salida: {
    title: 'Ajuste: descontar',
    help: 'Para corregir diferencias de inventario, roturas o descarte de un lote específico.',
  },
  ajuste_entrada: {
    title: 'Ajuste: sumar',
    help: 'Para corregir un conteo físico que encontró más unidades que el sistema.',
  },
};

type Field = 'quantity' | 'lot_id' | 'reason' | 'reference_document' | 'warehouse_id';

export default function MovementModal({ open, onClose, product, allowAdjustments }: MovementModalProps) {
  const [kind, setKind] = useState<Kind>('salida');
  const [quantity, setQuantity] = useState('');
  const [lotId, setLotId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<FieldErrors<Field>>({});

  const { data: lots = [] } = useLots(product.id, false);
  const { data: warehouses = [] } = useWarehouses();
  const createMovement = useCreateMovement();
  const unit = product.unit?.abbreviation ?? '';

  useEffect(() => {
    if (open) {
      setKind('salida');
      setQuantity('');
      setLotId('');
      setWarehouseId('');
      setReason('');
      setReference('');
      setErrors({});
    }
  }, [open]);

  const kinds: Kind[] = allowAdjustments ? ['salida', 'ajuste_salida', 'ajuste_entrada'] : ['salida'];
  const isAdjustment = kind !== 'salida';
  const selectedLot = lots.find((l) => String(l.id) === lotId);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const qty = parseDecimal(quantity);
    const e: FieldErrors<Field> = {};
    if (qty == null || Number.isNaN(qty) || qty <= 0) e.quantity = 'Escribe una cantidad mayor que cero';
    else if (kind === 'salida' && qty > product.stock.total_stock)
      e.quantity = `Solo hay ${formatNumber(product.stock.total_stock)} ${unit} disponibles`;
    else if (kind === 'ajuste_salida' && selectedLot && qty > selectedLot.current_quantity)
      e.quantity = `El lote solo tiene ${formatNumber(selectedLot.current_quantity)} ${unit}`;
    if (isAdjustment && !lotId) e.lot_id = 'Selecciona el lote a ajustar';
    if (isAdjustment && reason.trim().length < 3) e.reason = 'Explica el motivo del ajuste';
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    const payload: MovementInput = {
      movement_type: kind,
      quantity: qty as number,
      reason: emptyToNull(reason),
      reference_document: emptyToNull(reference),
      ...(kind === 'salida'
        ? { product_id: product.id, warehouse_id: warehouseId ? Number(warehouseId) : null }
        : { lot_id: Number(lotId) }),
    };

    try {
      const result = await createMovement.mutateAsync(payload);
      if (kind === 'salida') {
        const detail = result.lots.map((l) => `${l.lot_number} (${formatNumber(l.quantity)})`).join(', ');
        toast.success(`Salida registrada. Se descontó de: ${detail}`, { duration: 6000 });
      } else {
        toast.success('Ajuste registrado');
      }
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo registrar el movimiento'));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={createMovement.isPending}
      title={allowAdjustments ? 'Registrar salida o ajuste' : 'Registrar salida'}
      description={`${product.name} · Stock actual: ${formatNumber(product.stock.total_stock)} ${unit}`}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={createMovement.isPending}>
            Cancelar
          </button>
          <button type="submit" form="movement-form" className="btn-primary" disabled={createMovement.isPending}>
            {createMovement.isPending ? 'Guardando…' : 'Registrar'}
          </button>
        </>
      }
    >
      <form id="movement-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        {kinds.length > 1 && (
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-700">Tipo de movimiento</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {kinds.map((k) => (
                <label
                  key={k}
                  className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${
                    kind === k ? 'border-primary-500 bg-primary-50 text-primary-800' : 'border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
                  {KIND_LABELS[k].title}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">{KIND_LABELS[kind].help}</p>

        {isAdjustment ? (
          <SelectField
            label="Lote"
            required
            value={lotId}
            onChange={(v) => {
              setLotId(v);
              setErrors((e) => ({ ...e, lot_id: undefined }));
            }}
            placeholder="Selecciona el lote…"
            options={lots.map((l) => ({
              value: l.id,
              label: `${l.lot_number} — vence ${formatDate(l.expiry_date)} — ${formatNumber(l.current_quantity)} ${unit}`,
            }))}
            error={errors.lot_id}
          />
        ) : (
          <SelectField
            label="Bodega"
            value={warehouseId}
            onChange={setWarehouseId}
            placeholder="Cualquier bodega"
            options={warehouses.map((w) => ({ value: w.id, label: w.name }))}
            hint="Déjalo en 'Cualquier bodega' para descontar del lote que vence primero sin importar dónde esté."
          />
        )}

        <FormField
          label={`Cantidad (${unit})`}
          required
          inputMode="decimal"
          value={quantity}
          onChange={(v) => {
            setQuantity(v);
            setErrors((e) => ({ ...e, quantity: undefined }));
          }}
          error={errors.quantity}
        />
        <FormField
          label="Motivo"
          required={isAdjustment}
          multiline
          value={reason}
          onChange={(v) => {
            setReason(v);
            setErrors((e) => ({ ...e, reason: undefined }));
          }}
          error={errors.reason}
          placeholder={isAdjustment ? 'Ej.: conteo físico del 01/12, frasco roto…' : 'Opcional'}
        />
        <FormField label="Documento de referencia" value={reference} onChange={setReference} placeholder="Requisición, remisión…" />
      </form>
    </Modal>
  );
}
