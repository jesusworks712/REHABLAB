import { useEffect, useState } from 'react';
import type { AxiosResponse } from 'axios';
import { Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import SelectField from '@/components/ui/SelectField';
import { productService, catalogService } from '@/services/api';
import { getErrorMessage } from '@/lib/errors';
import type { ProductInput, ProductType, LabSection, MeasurementUnit, Product } from '@/types';
import { PRODUCT_TYPES } from '@/types';

interface Props {
  productId: number | null;
  onClose: () => void;
  onSaved: (product: Product) => void;
}

const BLANK: ProductInput = {
  name: '',
  internal_code: null,
  skylab_code: null,
  generic_name: null,
  brand: null,
  presentation: null,
  section_id: 0,
  unit_id: 0,
  stock_minimum: 0,
  stock_maximum: null,
  units_per_presentation: 1,
  monthly_controls: 0,
  invima_registry: null,
  invima_expiry_date: null,
  is_reagent: false,
  requires_refrigeration: false,
  product_type: null,
  risk_class: null,
  storage_temperature_min: null,
  storage_temperature_max: null,
};

function str(v: number | null | undefined): string {
  return v == null ? '' : String(v);
}
function num(v: string): number | null {
  const n = parseFloat(v.replace(',', '.'));
  return v.trim() === '' || Number.isNaN(n) ? null : n;
}

export default function ProductQuickModal({ productId, onClose, onSaved }: Props) {
  const isEdit = productId !== null;
  const [form, setForm] = useState<ProductInput>(BLANK);
  const [sections, setSections] = useState<LabSection[]>([]);
  const [units, setUnits] = useState<MeasurementUnit[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    productService.sections().then((r: AxiosResponse<LabSection[]>) => setSections(r.data)).catch(() => {});
    catalogService.units().then((r: AxiosResponse<MeasurementUnit[]>) => setUnits(r.data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isEdit) return;
    setLoading(true);
    productService.get(productId!)
      .then((r: AxiosResponse<Product>) => {
        const p = r.data;
        setForm({
          name: p.name,
          internal_code: p.internal_code,
          skylab_code: p.skylab_code,
          generic_name: p.generic_name,
          brand: p.brand,
          presentation: p.presentation,
          section_id: p.section_id ?? 0,
          unit_id: p.unit_id ?? 0,
          stock_minimum: p.stock_minimum,
          stock_maximum: p.stock_maximum,
          units_per_presentation: p.units_per_presentation ?? 1,
          monthly_controls: p.monthly_controls ?? 0,
          invima_registry: p.invima_registry,
          invima_expiry_date: p.invima_expiry_date,
          is_reagent: p.is_reagent,
          requires_refrigeration: p.requires_refrigeration,
          product_type: p.product_type ?? null,
          risk_class: p.risk_class ?? null,
          storage_temperature_min: p.storage_temperature_min,
          storage_temperature_max: p.storage_temperature_max,
        });
      })
      .catch(() => toast.error('No se pudo cargar el producto'))
      .finally(() => setLoading(false));
  }, [isEdit, productId]);

  const set = (field: keyof ProductInput, value: unknown) => {
    setForm((f) => ({ ...f, [field]: value }));
    setErrors((e) => ({ ...e, [field]: '' }));
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = 'El nombre es obligatorio';
    if (!form.section_id) e.section_id = 'Elige la seccion';
    if (!form.unit_id) e.unit_id = 'Elige la unidad de medida';
    if ((form.units_per_presentation ?? 0) <= 0) e.units_per_presentation = 'El rendimiento debe ser mayor que cero';
    if (form.invima_expiry_date && !form.invima_registry) e.invima_registry = 'Indica el registro INVIMA';
    return e;
  };

  const handleSubmit = async () => {
    const e = validate();
    if (Object.keys(e).length) { setErrors(e); return; }
    setSaving(true);
    try {
      const res: AxiosResponse<Product> = isEdit
        ? await productService.update(productId!, form)
        : await productService.create(form);
      toast.success(isEdit ? 'Producto actualizado' : 'Producto creado');
      onSaved(res.data);
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, 'No se pudo guardar el producto'));
    } finally {
      setSaving(false);
    }
  };

  const sectionOptions = sections.map((s) => ({ value: s.id, label: s.name }));
  const unitOptions = units.map((u) => ({ value: u.id, label: u.name + ' (' + u.abbreviation + ')' }));
  const typeOptions = [
    { value: '', label: 'Sin clasificar' },
    ...PRODUCT_TYPES.map((t) => ({ value: t.value, label: t.label })),
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="relative w-full max-w-2xl rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-slate-900">
            {isEdit ? 'Editar producto' : 'Nuevo producto en el catalogo'}
          </h2>
          <button type="button" className="btn-ghost p-1" onClick={onClose} aria-label="Cerrar">
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
          </div>
        ) : (
          <div className="max-h-[70vh] overflow-y-auto px-6 py-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="Nombre del producto"
                required
                className="sm:col-span-2"
                value={form.name}
                onChange={(v) => set('name', v)}
                error={errors.name}
              />
              <FormField
                label="Codigo interno"
                value={form.internal_code ?? ''}
                onChange={(v) => set('internal_code', v || null)}
              />
              <FormField
                label="Codigo de referencia"
                value={form.skylab_code ?? ''}
                onChange={(v) => set('skylab_code', v || null)}
              />
              <FormField
                label="Nombre generico"
                value={form.generic_name ?? ''}
                onChange={(v) => set('generic_name', v || null)}
              />
              <FormField
                label="Marca"
                value={form.brand ?? ''}
                onChange={(v) => set('brand', v || null)}
              />
              <FormField
                label="Presentacion"
                value={form.presentation ?? ''}
                onChange={(v) => set('presentation', v || null)}
                className="sm:col-span-2"
              />
              <SelectField
                label="Seccion del laboratorio"
                required
                value={form.section_id || ''}
                onChange={(v) => set('section_id', Number(v))}
                options={sectionOptions}
                placeholder="Selecciona la seccion..."
                error={errors.section_id}
              />
              <SelectField
                label="Unidad de medida"
                required
                value={form.unit_id || ''}
                onChange={(v) => set('unit_id', Number(v))}
                options={unitOptions}
                placeholder="Selecciona la unidad..."
                error={errors.unit_id}
              />
              <SelectField
                label="Tipo de producto"
                value={form.product_type ?? ''}
                onChange={(v) => set('product_type', (v as ProductType) || null)}
                options={typeOptions}
              />
              <FormField
                label="Rendimiento (unidades por presentacion)"
                type="number"
                value={str(form.units_per_presentation)}
                onChange={(v) => set('units_per_presentation', num(v) ?? 1)}
                error={errors.units_per_presentation}
              />
              <FormField
                label="Stock minimo"
                type="number"
                value={str(form.stock_minimum)}
                onChange={(v) => set('stock_minimum', num(v) ?? 0)}
              />
              <FormField
                label="Stock maximo"
                type="number"
                value={str(form.stock_maximum)}
                onChange={(v) => set('stock_maximum', num(v))}
              />
              <FormField
                label="Registro INVIMA"
                value={form.invima_registry ?? ''}
                onChange={(v) => set('invima_registry', v || null)}
                error={errors.invima_registry}
              />
              <FormField
                label="Vencimiento INVIMA"
                type="date"
                value={form.invima_expiry_date ?? ''}
                onChange={(v) => set('invima_expiry_date', v || null)}
              />
              <div className="flex items-center gap-4 sm:col-span-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded"
                    checked={form.is_reagent}
                    onChange={(e) => set('is_reagent', e.target.checked)}
                  />
                  Es reactivo
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded"
                    checked={form.requires_refrigeration}
                    onChange={(e) => set('requires_refrigeration', e.target.checked)}
                  />
                  Requiere refrigeracion
                </label>
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-3 border-t border-slate-200 px-6 py-4">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={handleSubmit}
            disabled={saving || loading}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {isEdit ? 'Guardar cambios' : 'Crear producto'}
          </button>
        </div>
      </div>
    </div>
  );
}