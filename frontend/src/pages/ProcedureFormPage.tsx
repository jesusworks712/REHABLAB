import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams } from 'react-router-dom';

import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useProcedure, useSaveProcedure } from '@/hooks/useProcedures';
import { useSections } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import type { FieldErrors } from '@/lib/forms';
import { PageSkeleton } from '@/components/ui/Skeleton';

type Field = 'cups_code' | 'name' | 'description' | 'section_id' | 'estimated_minutes';

export default function ProcedureFormPage() {
  const { id } = useParams();
  const procedureId = id ? Number(id) : undefined;
  const isEdit = procedureId !== undefined;
  const navigate = useNavigate();

  const procedure = useProcedure(procedureId);
  const { data: sections = [] } = useSections();
  const save = useSaveProcedure(procedureId);

  const [values, setValues] = useState<Record<Field, string>>({
    cups_code: '',
    name: '',
    description: '',
    section_id: '',
    estimated_minutes: '',
  });
  const [isActive, setIsActive] = useState(true);
  const [requiresSpecialist, setRequiresSpecialist] = useState(false);
  const [errors, setErrors] = useState<FieldErrors<Field>>({});
  const [loaded, setLoaded] = useState(!isEdit);

  useEffect(() => {
    const p = procedure.data;
    if (isEdit && p && !loaded) {
      setValues({
        cups_code: p.cups_code,
        name: p.name,
        description: p.description ?? '',
        section_id: p.section_id ? String(p.section_id) : '',
        estimated_minutes: p.estimated_minutes ? String(p.estimated_minutes) : '',
      });
      setIsActive(p.is_active);
      setRequiresSpecialist(p.requires_specialist);
      setLoaded(true);
    }
  }, [isEdit, procedure.data, loaded]);

  const set = (field: Field) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const e: FieldErrors<Field> = {};
    if (values.cups_code.trim().length < 3) e.cups_code = 'Escribe el código CUPS';
    if (values.name.trim().length < 3) e.name = 'Escribe el nombre del procedimiento';
    if (!values.section_id) e.section_id = 'Selecciona la sección';
    const minutes = values.estimated_minutes.trim() ? Number(values.estimated_minutes) : null;
    if (minutes != null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440))
      e.estimated_minutes = 'Escribe minutos enteros entre 1 y 1440';
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    try {
      const saved = await save.mutateAsync({
        cups_code: values.cups_code.trim(),
        name: values.name.trim(),
        description: emptyToNull(values.description),
        section_id: Number(values.section_id),
        estimated_minutes: minutes,
        requires_specialist: requiresSpecialist,
        is_active: isActive,
      });
      toast.success(isEdit ? 'Procedimiento actualizado' : 'Procedimiento creado');
      navigate(`/procedimientos/${saved.id}`);
    } catch (error) {
      const message = getErrorMessage(error, 'No se pudo guardar el procedimiento');
      if (message.includes('CUPS')) setErrors((prev) => ({ ...prev, cups_code: message }));
      else toast.error(message);
    }
  };

  if (isEdit && procedure.isLoading) {
    return (
      <PageSkeleton label="Cargando…" />
    );
  }

  const backTo = isEdit ? `/procedimientos/${procedureId}` : '/procedimientos';

  return (
    <>
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Volver
      </Link>
      <PageHeader title={isEdit ? 'Editar procedimiento' : 'Nuevo procedimiento'} description="Los campos marcados con * son obligatorios" />

      <form onSubmit={handleSubmit} noValidate className="card max-w-3xl space-y-4 p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            label="Código CUPS"
            required
            value={values.cups_code}
            onChange={set('cups_code')}
            error={errors.cups_code}
            placeholder="Ej.: 903841"
          />
          <FormField label="Nombre" required className="sm:col-span-2" value={values.name} onChange={set('name')} error={errors.name} />
        </div>
        <FormField label="Descripción" multiline value={values.description} onChange={set('description')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Sección del laboratorio"
            required
            value={values.section_id}
            onChange={set('section_id')}
            placeholder="Selecciona…"
            options={sections.map((s) => ({ value: s.id, label: s.name }))}
            error={errors.section_id}
          />
          <FormField
            label="Tiempo estimado (minutos)"
            inputMode="numeric"
            value={values.estimated_minutes}
            onChange={set('estimated_minutes')}
            error={errors.estimated_minutes}
            hint="Se usa para calcular el costo de mano de obra del examen"
          />
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:gap-8">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
              checked={requiresSpecialist}
              onChange={(e) => setRequiresSpecialist(e.target.checked)}
            />
            Requiere bacteriólogo(a)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Activo (se puede registrar y costear)
          </label>
        </div>

        <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
          <Link to={backTo} className="btn-secondary">
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={save.isPending}>
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {save.isPending ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Crear procedimiento'}
          </button>
        </div>
      </form>
    </>
  );
}
