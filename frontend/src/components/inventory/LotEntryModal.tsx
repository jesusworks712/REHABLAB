import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useCreateLot } from '@/hooks/useLots';
import { useSuppliers, useWarehouses } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import type { FieldErrors } from '@/lib/forms';
import { formatCOP, todayBogota } from '@/lib/format';
import type { ProductDetail } from '@/types';

interface LotEntryModalProps {
  open: boolean;
  onClose: () => void;
  product: ProductDetail;
}

type Field =
  | 'lot_number'
  | 'warehouse_id'
  | 'supplier_id'
  | 'initial_quantity'
  | 'unit_cost'
  | 'invoice_number'
  | 'manufacture_date'
  | 'expiry_date'
  | 'notes';

const EMPTY: Record<Field, string> = {
  lot_number: '',
  warehouse_id: '',
  supplier_id: '',
  initial_quantity: '',
  unit_cost: '',
  invoice_number: '',
  manufacture_date: '',
  expiry_date: '',
  notes: '',
};

export default function LotEntryModal({ open, onClose, product }: LotEntryModalProps) {
  const [values, setValues] = useState(EMPTY);
  const [certificate, setCertificate] = useState(false);
  const [errors, setErrors] = useState<FieldErrors<Field>>({});
  const { data: warehouses = [] } = useWarehouses();
  const { data: suppliers = [] } = useSuppliers();
  const createLot = useCreateLot();

  useEffect(() => {
    if (open) {
      // Los reactivos refrigerados van por defecto a la nevera
      const fridge = product.requires_refrigeration ? warehouses.find((w) => w.temperature_controlled) : undefined;
      setValues({ ...EMPTY, warehouse_id: fridge ? String(fridge.id) : '' });
      setCertificate(false);
      setErrors({});
    }
    // Solo al abrir el modal (no al recargar la lista de bodegas)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (field: Field) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const quantity = parseDecimal(values.initial_quantity);
  const unitCost = parseDecimal(values.unit_cost);
  const total = useMemo(
    () => (quantity && unitCost && !Number.isNaN(quantity * unitCost) ? quantity * unitCost : null),
    [quantity, unitCost],
  );
  const unit = product.unit?.abbreviation ?? 'unidades';

  const validate = (): FieldErrors<Field> => {
    const e: FieldErrors<Field> = {};
    const today = todayBogota();
    if (!values.lot_number.trim()) e.lot_number = 'Escribe el número de lote';
    if (!values.warehouse_id) e.warehouse_id = 'Selecciona la bodega';
    if (quantity == null || Number.isNaN(quantity) || quantity <= 0) e.initial_quantity = 'Escribe una cantidad mayor que cero';
    if (unitCost == null || Number.isNaN(unitCost) || unitCost <= 0) e.unit_cost = 'Escribe un costo mayor que cero';
    if (!values.expiry_date) e.expiry_date = 'Indica la fecha de vencimiento';
    else if (values.expiry_date <= today) e.expiry_date = 'El lote ya está vencido o vence hoy';
    if (values.manufacture_date && values.expiry_date && values.expiry_date <= values.manufacture_date)
      e.expiry_date = 'Debe ser posterior a la fecha de fabricación';
    if (values.manufacture_date && values.manufacture_date > today)
      e.manufacture_date = 'La fecha de fabricación no puede ser futura';
    return e;
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    try {
      const lot = await createLot.mutateAsync({
        product_id: product.id,
        lot_number: values.lot_number.trim(),
        warehouse_id: Number(values.warehouse_id),
        supplier_id: values.supplier_id ? Number(values.supplier_id) : null,
        initial_quantity: quantity as number,
        unit_cost: unitCost as number,
        purchase_price: total,
        invoice_number: emptyToNull(values.invoice_number),
        manufacture_date: values.manufacture_date || null,
        expiry_date: values.expiry_date,
        certificate_of_analysis: certificate,
        notes: emptyToNull(values.notes),
      });
      toast.success(`Entrada registrada: lote ${lot.lot_number}`);
      onClose();
    } catch (error) {
      const message = getErrorMessage(error, 'No se pudo registrar la entrada');
      if (message.toLowerCase().includes('lote') && message.toLowerCase().includes('ya está registrado')) {
        setErrors({ lot_number: message });
      } else {
        toast.error(message);
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={createLot.isPending}
      size="lg"
      title="Registrar entrada"
      description={`Nuevo lote de ${product.name}`}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={createLot.isPending}>
            Cancelar
          </button>
          <button type="submit" form="lot-entry-form" className="btn-primary" disabled={createLot.isPending}>
            {createLot.isPending ? 'Guardando…' : 'Registrar entrada'}
          </button>
        </>
      }
    >
      <form id="lot-entry-form" onSubmit={handleSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
        <FormField label="Número de lote" required value={values.lot_number} onChange={set('lot_number')} error={errors.lot_number} />
        <FormField
          label="Fecha de vencimiento"
          required
          type="date"
          value={values.expiry_date}
          onChange={set('expiry_date')}
          error={errors.expiry_date}
        />
        <FormField
          label={`Cantidad recibida (${unit})`}
          required
          inputMode="decimal"
          value={values.initial_quantity}
          onChange={set('initial_quantity')}
          error={errors.initial_quantity}
        />
        <FormField
          label={`Costo por ${unit} (COP)`}
          required
          inputMode="decimal"
          value={values.unit_cost}
          onChange={set('unit_cost')}
          error={errors.unit_cost}
          hint={total != null ? `Valor total del lote: ${formatCOP(total)}` : undefined}
        />
        <SelectField
          label="Bodega"
          required
          value={values.warehouse_id}
          onChange={set('warehouse_id')}
          placeholder="Selecciona la bodega…"
          options={warehouses.map((w) => ({ value: w.id, label: w.name }))}
          error={errors.warehouse_id}
          hint={product.requires_refrigeration ? 'Este producto requiere refrigeración' : undefined}
        />
        <SelectField
          label="Proveedor"
          value={values.supplier_id}
          onChange={set('supplier_id')}
          placeholder={suppliers.length ? 'Sin proveedor' : 'No hay proveedores registrados'}
          options={suppliers.map((s) => ({ value: s.id, label: s.trade_name || s.business_name }))}
        />
        <FormField label="Número de factura" value={values.invoice_number} onChange={set('invoice_number')} />
        <FormField
          label="Fecha de fabricación"
          type="date"
          value={values.manufacture_date}
          onChange={set('manufacture_date')}
          error={errors.manufacture_date}
        />
        <FormField label="Observaciones" multiline className="sm:col-span-2" value={values.notes} onChange={set('notes')} />
        <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-slate-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
            checked={certificate}
            onChange={(e) => setCertificate(e.target.checked)}
          />
          Se recibió certificado de análisis
        </label>
      </form>
    </Modal>
  );
}
