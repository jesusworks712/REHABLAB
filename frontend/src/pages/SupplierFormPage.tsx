import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams } from 'react-router-dom';

import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import { useSaveSupplier, useSupplier } from '@/hooks/usePurchasing';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import type { FieldErrors } from '@/lib/forms';

type Field =
  | 'code'
  | 'business_name'
  | 'trade_name'
  | 'nit'
  | 'contact_name'
  | 'phone'
  | 'email'
  | 'address'
  | 'city'
  | 'department'
  | 'payment_terms_days'
  | 'notes';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export default function SupplierFormPage() {
  const { id } = useParams();
  const supplierId = id ? Number(id) : undefined;
  const isEdit = supplierId !== undefined;
  const navigate = useNavigate();
  const supplier = useSupplier(supplierId);
  const save = useSaveSupplier(supplierId);

  const [values, setValues] = useState<Record<Field, string>>({
    code: '',
    business_name: '',
    trade_name: '',
    nit: '',
    contact_name: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    department: '',
    payment_terms_days: '30',
    notes: '',
  });
  const [active, setActive] = useState(true);
  const [errors, setErrors] = useState<FieldErrors<Field>>({});
  const [loaded, setLoaded] = useState(!isEdit);

  useEffect(() => {
    const s = supplier.data;
    if (isEdit && s && !loaded) {
      setValues({
        code: s.code,
        business_name: s.business_name,
        trade_name: s.trade_name ?? '',
        nit: s.nit ?? '',
        contact_name: s.contact_name ?? '',
        phone: s.phone ?? '',
        email: s.email ?? '',
        address: s.address ?? '',
        city: s.city ?? '',
        department: s.department ?? '',
        payment_terms_days: String(s.payment_terms_days ?? 30),
        notes: s.notes ?? '',
      });
      setActive(s.is_active);
      setLoaded(true);
    }
  }, [isEdit, supplier.data, loaded]);

  const set = (field: Field) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const e: FieldErrors<Field> = {};
    if (!values.code.trim()) e.code = 'Escribe un código (ej.: PROV-006)';
    if (values.business_name.trim().length < 2) e.business_name = 'Escribe el nombre de la empresa';
    if (values.nit && !/^[0-9.\- ]+$/.test(values.nit)) e.nit = 'Solo números, puntos y guion (ej.: 900123456-7)';
    if (values.email && !EMAIL_RE.test(values.email.trim())) e.email = 'Escribe un correo válido';
    const days = Number(values.payment_terms_days);
    if (!Number.isInteger(days) || days < 0 || days > 365) e.payment_terms_days = 'Entre 0 y 365 días';
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    try {
      const saved = await save.mutateAsync({
        code: values.code.trim().toUpperCase(),
        business_name: values.business_name.trim(),
        trade_name: emptyToNull(values.trade_name),
        nit: emptyToNull(values.nit),
        contact_name: emptyToNull(values.contact_name),
        phone: emptyToNull(values.phone),
        email: emptyToNull(values.email),
        address: emptyToNull(values.address),
        city: emptyToNull(values.city),
        department: emptyToNull(values.department),
        payment_terms_days: days,
        notes: emptyToNull(values.notes),
        is_active: active,
      });
      toast.success(isEdit ? 'Proveedor actualizado' : 'Proveedor creado');
      navigate(`/suppliers/${saved.id}`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo guardar el proveedor'));
    }
  };

  if (isEdit && supplier.isLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary-500" aria-hidden /> Cargando…
      </div>
    );
  }

  const backTo = isEdit ? `/suppliers/${supplierId}` : '/suppliers';

  return (
    <>
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Volver
      </Link>
      <PageHeader title={isEdit ? 'Editar proveedor' : 'Nuevo proveedor'} description="Los campos marcados con * son obligatorios" />

      <form onSubmit={handleSubmit} noValidate className="max-w-3xl space-y-6">
        <Section title="Empresa">
          <FormField label="Código" required value={values.code} onChange={set('code')} error={errors.code} placeholder="PROV-006" hint="Único; se guarda en mayúsculas" />
          <FormField label="NIT" value={values.nit} onChange={set('nit')} error={errors.nit} placeholder="900123456-7" />
          <FormField label="Empresa (razón social)" required className="sm:col-span-2" value={values.business_name} onChange={set('business_name')} error={errors.business_name} />
          <FormField label="Nombre comercial" value={values.trade_name} onChange={set('trade_name')} />
          <FormField
            label="Plazo de pago (días)"
            type="number"
            inputMode="numeric"
            min={0}
            max={365}
            value={values.payment_terms_days}
            onChange={set('payment_terms_days')}
            error={errors.payment_terms_days}
          />
        </Section>

        <Section title="Contacto">
          <FormField label="Nombre de contacto" value={values.contact_name} onChange={set('contact_name')} />
          <FormField label="Teléfono" type="tel" value={values.phone} onChange={set('phone')} />
          <FormField label="Correo" type="email" className="sm:col-span-2" value={values.email} onChange={set('email')} error={errors.email} hint="A este correo se envía la orden de compra" />
          <FormField label="Dirección" className="sm:col-span-2" value={values.address} onChange={set('address')} />
          <FormField label="Ciudad" value={values.city} onChange={set('city')} />
          <FormField label="Departamento" value={values.department} onChange={set('department')} />
        </Section>

        <Section title="Otros">
          <FormField label="Notas" multiline className="sm:col-span-2" value={values.notes} onChange={set('notes')} />
          {isEdit && (
            <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={active} onChange={(e) => setActive(e.target.checked)} />
              Proveedor activo (los inactivos no aparecen al crear pedidos)
            </label>
          )}
        </Section>

        <div className="flex justify-end gap-3">
          <Link to={backTo} className="btn-secondary">
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={save.isPending}>
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {isEdit ? 'Guardar cambios' : 'Crear proveedor'}
          </button>
        </div>
      </form>
    </>
  );
}
