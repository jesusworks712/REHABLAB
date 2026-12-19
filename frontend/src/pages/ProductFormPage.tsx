import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useCreateProduct, useProduct, useSections, useUnits, useUpdateProduct } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, numberToText, parseDecimal } from '@/lib/forms';
import type { FieldErrors } from '@/lib/forms';
import { PRODUCT_TYPES } from '@/types';
import type { Product, ProductInput, ProductType } from '@/types';
import { PageSkeleton } from '@/components/ui/Skeleton';

type Field =
  | 'name'
  | 'skylab_code'
  | 'internal_code'
  | 'generic_name'
  | 'brand'
  | 'presentation'
  | 'section_id'
  | 'unit_id'
  | 'stock_minimum'
  | 'stock_maximum'
  | 'units_per_presentation'
  | 'monthly_controls'
  | 'invima_registry'
  | 'product_type'
  | 'risk_class'
  | 'invima_expiry_date'
  | 'storage_temperature_min'
  | 'storage_temperature_max';

type Values = Record<Field, string> & { is_reagent: boolean; requires_refrigeration: boolean };

const EMPTY: Values = {
  name: '',
  skylab_code: '',
  internal_code: '',
  generic_name: '',
  brand: '',
  presentation: '',
  section_id: '',
  unit_id: '',
  stock_minimum: '0',
  stock_maximum: '',
  units_per_presentation: '1',
  monthly_controls: '0',
  invima_registry: '',
  product_type: '',
  risk_class: '',
  invima_expiry_date: '',
  storage_temperature_min: '',
  storage_temperature_max: '',
  is_reagent: false,
  requires_refrigeration: false,
};

function toValues(p: Product): Values {
  return {
    name: p.name,
    skylab_code: p.skylab_code ?? '',
    internal_code: p.internal_code ?? '',
    generic_name: p.generic_name ?? '',
    brand: p.brand ?? '',
    presentation: p.presentation ?? '',
    section_id: numberToText(p.section_id),
    unit_id: numberToText(p.unit_id),
    stock_minimum: numberToText(p.stock_minimum),
    stock_maximum: numberToText(p.stock_maximum),
    units_per_presentation: numberToText(p.units_per_presentation ?? 1),
    monthly_controls: numberToText(p.monthly_controls ?? 0),
    invima_registry: p.invima_registry ?? '',
    product_type: p.product_type ?? '',
    risk_class: p.risk_class ?? '',
    invima_expiry_date: p.invima_expiry_date ?? '',
    storage_temperature_min: numberToText(p.storage_temperature_min),
    storage_temperature_max: numberToText(p.storage_temperature_max),
    is_reagent: p.is_reagent,
    requires_refrigeration: p.requires_refrigeration,
  };
}

function validate(v: Values): FieldErrors<Field> {
  const e: FieldErrors<Field> = {};
  const num = (field: Field) => parseDecimal(v[field]);

  if (v.name.trim().length < 2) e.name = 'Escribe el nombre del producto';
  if (!v.section_id) e.section_id = 'Selecciona la sección del laboratorio';
  if (!v.unit_id) e.unit_id = 'Selecciona la unidad de medida';

  const min = num('stock_minimum');
  const max = num('stock_maximum');
  if (min == null || Number.isNaN(min) || min < 0) e.stock_minimum = 'Escribe un número igual o mayor que cero';
  if (max != null && (Number.isNaN(max) || max < 0)) e.stock_maximum = 'Escribe un número válido';
  else if (max != null && min != null && max < min) e.stock_maximum = 'Debe ser mayor o igual al stock mínimo';
  const yieldPer = num('units_per_presentation');
  if (yieldPer == null || Number.isNaN(yieldPer) || yieldPer <= 0) e.units_per_presentation = 'Escribe un número mayor que cero';
  const controls = num('monthly_controls');
  if (controls != null && (Number.isNaN(controls) || controls < 0)) e.monthly_controls = 'Escribe un número igual o mayor que cero';

  const tMin = num('storage_temperature_min');
  const tMax = num('storage_temperature_max');
  if (tMin != null && (Number.isNaN(tMin) || tMin < -90 || tMin > 60)) e.storage_temperature_min = 'Entre -90 y 60 °C';
  if (tMax != null && (Number.isNaN(tMax) || tMax < -90 || tMax > 60)) e.storage_temperature_max = 'Entre -90 y 60 °C';
  else if (tMin != null && tMax != null && tMin > tMax) e.storage_temperature_max = 'Debe ser mayor o igual a la mínima';

  if (v.invima_expiry_date && !v.invima_registry.trim()) e.invima_registry = 'Escribe el registro INVIMA';
  return e;
}

function toPayload(v: Values): ProductInput {
  return {
    name: v.name.trim(),
    skylab_code: emptyToNull(v.skylab_code),
    internal_code: emptyToNull(v.internal_code),
    generic_name: emptyToNull(v.generic_name),
    brand: emptyToNull(v.brand),
    presentation: emptyToNull(v.presentation),
    section_id: Number(v.section_id),
    unit_id: Number(v.unit_id),
    stock_minimum: parseDecimal(v.stock_minimum) ?? 0,
    stock_maximum: parseDecimal(v.stock_maximum),
    units_per_presentation: parseDecimal(v.units_per_presentation) ?? 1,
    monthly_controls: parseDecimal(v.monthly_controls) ?? 0,
    invima_registry: emptyToNull(v.invima_registry),
    product_type: (v.product_type || null) as ProductType | null,
    risk_class: emptyToNull(v.risk_class),
    invima_expiry_date: v.invima_expiry_date || null,
    is_reagent: v.is_reagent,
    requires_refrigeration: v.requires_refrigeration,
    storage_temperature_min: parseDecimal(v.storage_temperature_min),
    storage_temperature_max: parseDecimal(v.storage_temperature_max),
  };
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export default function ProductFormPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const productId = id ? Number(id) : undefined;
  const isEdit = productId !== undefined;
  const navigate = useNavigate();

  const product = useProduct(productId);
  const { data: sections = [] } = useSections();
  const { data: units = [] } = useUnits();
  const createProduct = useCreateProduct();
  const updateProduct = useUpdateProduct(productId ?? 0);
  const saving = createProduct.isPending || updateProduct.isPending;

  const prefillName = !isEdit ? (searchParams.get('name') ?? '') : '';
  const [values, setValues] = useState<Values>(() => prefillName ? { ...EMPTY, name: prefillName } : EMPTY);
  const [errors, setErrors] = useState<FieldErrors<Field>>({});
  const [loaded, setLoaded] = useState(!isEdit);

  useEffect(() => {
    if (isEdit && product.data && !loaded) {
      setValues(toValues(product.data));
      setLoaded(true);
    }
  }, [isEdit, product.data, loaded]);

  const set = (field: Field) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      toast.error('Revisa los campos marcados en rojo');
      return;
    }
    try {
      const payload = toPayload(values);
      const saved = isEdit ? await updateProduct.mutateAsync(payload) : await createProduct.mutateAsync(payload);
      toast.success(isEdit ? 'Producto actualizado' : 'Producto creado');
      navigate(`/productos/${saved.id}`);
    } catch (error) {
      const message = getErrorMessage(error, 'No se pudo guardar el producto');
      // Duplicados: mostrar el error junto al campo correspondiente
      if (message.includes('referencia')) setErrors((e) => ({ ...e, skylab_code: message }));
      else if (message.includes('código interno')) setErrors((e) => ({ ...e, internal_code: message }));
      else toast.error(message);
    }
  };

  if (isEdit && product.isLoading) {
    return (
      <PageSkeleton label="Cargando producto…" />
    );
  }
  if (isEdit && product.isError) {
    return (
      <div className="py-20 text-center text-slate-600">
        No se encontró el producto.{' '}
        <Link to="/productos" className="text-primary-700 hover:underline">
          Volver a productos
        </Link>
      </div>
    );
  }

  const backTo = isEdit ? `/productos/${productId}` : '/productos';

  return (
    <>
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Volver
      </Link>
      <PageHeader
        title={isEdit ? 'Editar producto' : 'Nuevo producto'}
        description="Los campos marcados con * son obligatorios"
      />

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <Section title="Identificación">
          <FormField label="Nombre" required className="sm:col-span-2" value={values.name} onChange={set('name')} error={errors.name} />
          <FormField
            label="Código de referencia"
            value={values.skylab_code}
            onChange={set('skylab_code')}
            error={errors.skylab_code}
            hint="Código externo del producto para referencia cruzada"
          />
          <FormField label="Código interno" value={values.internal_code} onChange={set('internal_code')} error={errors.internal_code} />
          <SelectField
            label="Sección del laboratorio"
            required
            value={values.section_id}
            onChange={set('section_id')}
            placeholder="Selecciona…"
            options={sections.map((s) => ({ value: s.id, label: s.name }))}
            error={errors.section_id}
          />
          <SelectField
            label="Unidad de medida"
            required
            value={values.unit_id}
            onChange={set('unit_id')}
            placeholder="Selecciona…"
            options={units.map((u) => ({ value: u.id, label: `${u.name} (${u.abbreviation})` }))}
            error={errors.unit_id}
            hint="Unidad en la que se cuenta el stock y se registra el consumo"
          />
          <FormField label="Nombre genérico" value={values.generic_name} onChange={set('generic_name')} />
          <FormField label="Marca" value={values.brand} onChange={set('brand')} />
          <FormField
            label="Presentación"
            className="sm:col-span-2"
            value={values.presentation}
            onChange={set('presentation')}
            placeholder="Ej.: Kit 4 x 20 ml, Frasco x 1000 ml"
          />
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
              checked={values.is_reagent}
              onChange={(e) => setValues((v) => ({ ...v, is_reagent: e.target.checked }))}
            />
            Es un reactivo
          </label>
          <SelectField
            label="Tipo"
            value={values.product_type}
            onChange={set('product_type')}
            placeholder="Sin clasificar"
            options={PRODUCT_TYPES}
            hint="Agrupa el Kardex como el formato del laboratorio (reactivos, controles, calibradores…)"
          />
        </Section>

        <Section title="Control de stock" description="El sistema alerta cuando el stock baja del mínimo">
          <FormField
            label="Stock mínimo"
            required
            inputMode="decimal"
            value={values.stock_minimum}
            onChange={set('stock_minimum')}
            error={errors.stock_minimum}
          />
          <FormField
            label="Stock máximo"
            inputMode="decimal"
            value={values.stock_maximum}
            onChange={set('stock_maximum')}
            error={errors.stock_maximum}
          />
          <FormField
            label="Rendimiento por presentación"
            required
            inputMode="decimal"
            value={values.units_per_presentation}
            onChange={set('units_per_presentation')}
            error={errors.units_per_presentation}
            hint="Unidades de medida que trae cada caja o kit (p. ej. 100 pruebas). La estadística de pedidos divide por este valor."
          />
          <FormField
            label="Controles y validaciones por mes"
            inputMode="decimal"
            value={values.monthly_controls}
            onChange={set('monthly_controls')}
            error={errors.monthly_controls}
            hint="Consumo mensual fuera de los exámenes (controles de calidad, calibraciones). Se suma en la estadística."
          />
        </Section>

        <Section title="Registro sanitario INVIMA">
          <FormField
            label="Registro INVIMA"
            value={values.invima_registry}
            onChange={set('invima_registry')}
            error={errors.invima_registry}
            placeholder="Ej.: INVIMA 2020RD-0001234"
          />
          <FormField
            label="Clasificación del riesgo"
            value={values.risk_class}
            onChange={set('risk_class')}
            placeholder="Ej.: II"
            hint="La del registro INVIMA (I, II, III…); sale en el Kardex"
          />
          <FormField
            label="Fecha de vencimiento del registro"
            type="date"
            value={values.invima_expiry_date}
            onChange={set('invima_expiry_date')}
            error={errors.invima_expiry_date}
          />
        </Section>

        <Section title="Almacenamiento">
          <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
              checked={values.requires_refrigeration}
              onChange={(e) => setValues((v) => ({ ...v, requires_refrigeration: e.target.checked }))}
            />
            Requiere refrigeración
          </label>
          <FormField
            label="Temperatura mínima (°C)"
            inputMode="decimal"
            value={values.storage_temperature_min}
            onChange={set('storage_temperature_min')}
            error={errors.storage_temperature_min}
            placeholder="Ej.: 2"
          />
          <FormField
            label="Temperatura máxima (°C)"
            inputMode="decimal"
            value={values.storage_temperature_max}
            onChange={set('storage_temperature_max')}
            error={errors.storage_temperature_max}
            placeholder="Ej.: 8"
          />
        </Section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Link to={backTo} className="btn-secondary">
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {saving ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Crear producto'}
          </button>
        </div>
      </form>
    </>
  );
}
