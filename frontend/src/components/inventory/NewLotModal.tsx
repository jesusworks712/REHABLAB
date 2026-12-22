import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useCreateLot } from '@/hooks/useLots';
import { useProductOptions, useSuppliers, useWarehouses } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import type { FieldErrors } from '@/lib/forms';
import { formatCOP, todayBogota } from '@/lib/format';
import type { Product } from '@/types';

interface Props {
  open: boolean;
  onClose: () => void;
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

export default function NewLotModal({ open, onClose }: Props) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [product, setProduct] = useState<Product | null>(null);
  const [values, setValues] = useState(EMPTY);
  const [certificate, setCertificate] = useState(false);
  const [errors, setErrors] = useState<FieldErrors<Field>>({});
  const { data: products = [] } = useProductOptions();
  const { data: warehouses = [] } = useWarehouses();
  const { data: suppliers = [] } = useSuppliers();
  const createLot = useCreateLot();

  useEffect(() => {
    if (open) {
      setSearch('');
      setProduct(null);
      setValues(EMPTY);
      setCertificate(false);
      setErrors({});
    }
  }, [open]);

  // Reset lot fields when product changes
  useEffect(() => {
    if (!product) return;
    const fridge = product.requires_refrigeration ? warehouses.find((w) => w.temperature_controlled) : undefined;
    setValues({ ...EMPTY, warehouse_id: fridge ? String(fridge.id) : '' });
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products.slice(0, 20);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.internal_code ?? '').toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [products, search]);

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
  const unit = product?.unit?.abbreviation ?? 'unidades';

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
    if (!product) return;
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
      title="Nuevo lote"
      description={product ? `Registrar entrada para ${product.name}` : 'Busca el producto primero'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={createLot.isPending}>
            Cancelar
          </button>
          {product && (
            <button type="submit" form="new-lot-form" className="btn-primary" disabled={createLot.isPending}>
              {createLot.isPending ? 'Guardando…' : 'Registrar entrada'}
            </button>
          )}
        </>
      }
    >
      {/* Paso 1: buscar producto */}
      <div className="mb-4">
        <label className="mb-1 block text-sm font-medium text-slate-700">
          Producto <span className="text-danger-500">*</span>
        </label>
        {product ? (
          <div className="flex items-center justify-between rounded-lg border border-accent bg-accent/5 px-3 py-2">
            <div>
              <p className="font-medium text-slate-900">{product.name}</p>
              {product.internal_code && (
                <p className="font-mono text-xs text-slate-500">{product.internal_code}</p>
              )}
            </div>
            <button
              type="button"
              className="ml-2 text-xs text-slate-500 underline hover:text-slate-700"
              onClick={() => { setProduct(null); setSearch(''); }}
            >
              Cambiar
            </button>
          </div>
        ) : (
          <div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
              <input
                className="input pl-9"
                placeholder="Buscar por nombre o código…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoFocus
              />
            </div>
            <button
              type="button"
              className="mt-2 flex items-center gap-1.5 text-xs font-medium text-accent-600 hover:text-accent-700"
              onClick={() => { onClose(); navigate(`/productos/nuevo${search.trim() ? `?name=${encodeURIComponent(search.trim())}` : ''}`); }}
            >
              <Plus className="h-3.5 w-3.5" />
              Crear nuevo producto
            </button>
            {search && (
              <ul className="mt-1 max-h-56 overflow-auto rounded-lg border border-slate-200 bg-white">
                {filtered.length === 0 ? (
                  <>
                    <li className="px-3 py-2 text-sm text-slate-500">Sin resultados para «{search}»</li>
                    <li>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 border-t border-slate-100 px-3 py-2.5 text-left text-sm font-medium text-accent-600 hover:bg-accent/5"
                        onClick={() => { onClose(); navigate(`/productos/nuevo?name=${encodeURIComponent(search.trim())}`); }}
                      >
                        <Plus className="h-4 w-4 shrink-0" />
                        Crear producto «{search.trim()}»
                      </button>
                    </li>
                  </>
                ) : (
                  filtered.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className="w-full px-3 py-2 text-left text-sm hover:bg-accent/10"
                        onClick={() => setProduct(p)}
                      >
                        <span className="font-medium">{p.name}</span>
                        {p.internal_code && (
                          <span className="ml-2 font-mono text-xs text-slate-500">{p.internal_code}</span>
                        )}
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Paso 2: campos del lote (solo si hay producto) */}
      {product && (
        <form id="new-lot-form" onSubmit={handleSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
          <FormField label="Número de lote" required value={values.lot_number} onChange={set('lot_number')} error={errors.lot_number} />
          <FormField
            label="Fecha de vencimiento"
            required
            type="date"
            value={values.expiry_date}
            onChange={set('expiry_date')}
            error={errors.expiry_date}
          />
          <SelectField
            label="Bodega"
            required
            value={values.warehouse_id}
            onChange={set('warehouse_id')}
            options={warehouses.map((w) => ({ value: w.id, label: w.name }))}
            placeholder="Selecciona la bodega"
            error={errors.warehouse_id}
          />
          <SelectField
            label="Proveedor"
            value={values.supplier_id}
            onChange={set('supplier_id')}
            options={suppliers.map((s) => ({ value: s.id, label: s.business_name }))}
            placeholder="Sin proveedor"
          />
          <FormField
            label={`Cantidad (${unit})`}
            required
            inputMode="decimal"
            value={values.initial_quantity}
            onChange={set('initial_quantity')}
            error={errors.initial_quantity}
          />
          <FormField
            label="Costo unitario (COP)"
            required
            inputMode="decimal"
            value={values.unit_cost}
            onChange={set('unit_cost')}
            error={errors.unit_cost}
            hint={total != null ? `Total: ${formatCOP(total)}` : undefined}
          />
          <FormField label="N.° factura" value={values.invoice_number} onChange={set('invoice_number')} />
          <FormField
            label="Fecha de fabricación"
            type="date"
            value={values.manufacture_date}
            onChange={set('manufacture_date')}
            error={errors.manufacture_date}
          />
          <div className="sm:col-span-2">
            <FormField label="Observaciones" value={values.notes} onChange={set('notes')} />
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <input
              id="cert-new"
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300"
              checked={certificate}
              onChange={(e) => setCertificate(e.target.checked)}
            />
            <label htmlFor="cert-new" className="text-sm text-slate-700">Certificado de análisis recibido</label>
          </div>
        </form>
      )}
    </Modal>
  );
}
