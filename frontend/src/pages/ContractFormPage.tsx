import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams } from 'react-router-dom';

import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useContract, useSaveContract } from '@/hooks/useContracts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import type { FieldErrors } from '@/lib/forms';
import { todayBogota } from '@/lib/format';
import { CONTRACT_STATUS } from '@/lib/contracts';
import type { ContractStatus } from '@/types';

type Field =
  | 'entity_name'
  | 'entity_nit'
  | 'contract_number'
  | 'start_date'
  | 'end_date'
  | 'status'
  | 'contact_name'
  | 'contact_phone'
  | 'contact_email'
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

export default function ContractFormPage() {
  const { id } = useParams();
  const contractId = id ? Number(id) : undefined;
  const isEdit = contractId !== undefined;
  const navigate = useNavigate();
  const contract = useContract(contractId);
  const save = useSaveContract(contractId);

  const [values, setValues] = useState<Record<Field, string>>({
    entity_name: '',
    entity_nit: '',
    contract_number: '',
    start_date: todayBogota(),
    end_date: '',
    status: 'activo',
    contact_name: '',
    contact_phone: '',
    contact_email: '',
    notes: '',
  });
  const [errors, setErrors] = useState<FieldErrors<Field>>({});
  const [loaded, setLoaded] = useState(!isEdit);

  useEffect(() => {
    const c = contract.data;
    if (isEdit && c && !loaded) {
      setValues({
        entity_name: c.entity_name,
        entity_nit: c.entity_nit ?? '',
        contract_number: c.contract_number ?? '',
        start_date: c.start_date,
        end_date: c.end_date ?? '',
        status: c.status,
        contact_name: c.contact_name ?? '',
        contact_phone: c.contact_phone ?? '',
        contact_email: c.contact_email ?? '',
        notes: c.notes ?? '',
      });
      setLoaded(true);
    }
  }, [isEdit, contract.data, loaded]);

  const set = (field: Field) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const e: FieldErrors<Field> = {};
    if (values.entity_name.trim().length < 2) e.entity_name = 'Escribe el nombre de la EPS o aseguradora';
    if (values.entity_nit && !/^[0-9.\- ]+$/.test(values.entity_nit)) e.entity_nit = 'Solo números, puntos y guion (ej.: 900123456-7)';
    if (!values.start_date) e.start_date = 'Indica la fecha de inicio';
    if (values.end_date && values.start_date && values.end_date < values.start_date) e.end_date = 'No puede ser anterior a la fecha de inicio';
    if (values.contact_email && !EMAIL_RE.test(values.contact_email.trim())) e.contact_email = 'Escribe un correo válido';
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    try {
      const saved = await save.mutateAsync({
        entity_name: values.entity_name.trim(),
        entity_nit: emptyToNull(values.entity_nit),
        contract_number: emptyToNull(values.contract_number),
        start_date: values.start_date,
        end_date: values.end_date || null,
        status: values.status as ContractStatus,
        contact_name: emptyToNull(values.contact_name),
        contact_phone: emptyToNull(values.contact_phone),
        contact_email: emptyToNull(values.contact_email),
        notes: emptyToNull(values.notes),
      });
      if (saved.status === 'vencido' && values.status === 'activo') {
        toast('La fecha de fin ya pasó: el contrato quedó como vencido', { icon: 'ℹ️' });
      } else {
        toast.success(isEdit ? 'Contrato actualizado' : 'Contrato creado');
      }
      navigate(`/contratos/${saved.id}`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo guardar el contrato'));
    }
  };

  if (isEdit && contract.isLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary-500" aria-hidden /> Cargando…
      </div>
    );
  }

  const backTo = isEdit ? `/contratos/${contractId}` : '/contratos';

  return (
    <>
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Volver
      </Link>
      <PageHeader title={isEdit ? 'Editar contrato' : 'Nuevo contrato'} description="Los campos marcados con * son obligatorios" />

      <form onSubmit={handleSubmit} noValidate className="max-w-3xl space-y-6">
        <Section title="EPS / aseguradora">
          <FormField label="Nombre" required className="sm:col-span-2" value={values.entity_name} onChange={set('entity_name')} error={errors.entity_name} placeholder="Ej.: Nueva EPS, Sanitas, Asmet Salud" />
          <FormField label="NIT" value={values.entity_nit} onChange={set('entity_nit')} error={errors.entity_nit} placeholder="900123456-7" />
          <FormField label="Número de contrato" value={values.contract_number} onChange={set('contract_number')} />
        </Section>

        <Section title="Vigencia y estado">
          <FormField label="Fecha de inicio" required type="date" value={values.start_date} onChange={set('start_date')} error={errors.start_date} />
          <FormField label="Fecha de fin" type="date" value={values.end_date} onChange={set('end_date')} error={errors.end_date} hint="Vacío = indefinido" />
          <SelectField
            label="Estado"
            required
            value={values.status}
            onChange={set('status')}
            options={(Object.keys(CONTRACT_STATUS) as ContractStatus[]).map((s) => ({ value: s, label: CONTRACT_STATUS[s].label }))}
            hint="Solo en contratos activos se pueden registrar exámenes"
          />
        </Section>

        <Section title="Contacto en la EPS">
          <FormField label="Nombre del contacto" className="sm:col-span-2" value={values.contact_name} onChange={set('contact_name')} />
          <FormField label="Teléfono" type="tel" value={values.contact_phone} onChange={set('contact_phone')} />
          <FormField label="Correo" type="email" value={values.contact_email} onChange={set('contact_email')} error={errors.contact_email} />
        </Section>

        <section className="card p-5 sm:p-6">
          <FormField label="Observaciones" multiline value={values.notes} onChange={set('notes')} />
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Link to={backTo} className="btn-secondary">
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={save.isPending}>
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {save.isPending ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Crear contrato'}
          </button>
        </div>
      </form>
    </>
  );
}
