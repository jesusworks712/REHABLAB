import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useSaveOverhead } from '@/hooks/useCosting';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, numberToText, parseDecimal } from '@/lib/forms';
import type { FieldErrors } from '@/lib/forms';
import { formatCOP } from '@/lib/format';
import type { OverheadCategory, OverheadCost } from '@/types';

export const CATEGORY_LABELS: Record<OverheadCategory, string> = {
  mano_de_obra: 'Mano de obra',
  servicios_publicos: 'Servicios públicos',
  depreciacion_equipos: 'Depreciación de equipos',
  mantenimiento: 'Mantenimiento',
  administrativos: 'Administrativos',
};

type Field = 'name' | 'category' | 'monthly_amount' | 'monthly_hours' | 'position' | 'description' | 'effective_from' | 'effective_to';

interface OverheadModalProps {
  open: boolean;
  onClose: () => void;
  cost: OverheadCost | null;
  monthlyVolume: number | null;
}

export default function OverheadModal({ open, onClose, cost, monthlyVolume }: OverheadModalProps) {
  const [values, setValues] = useState<Record<Field, string>>({} as Record<Field, string>);
  const [errors, setErrors] = useState<FieldErrors<Field>>({});
  const save = useSaveOverhead(cost?.id);

  useEffect(() => {
    if (!open) return;
    setValues({
      name: cost?.name ?? '',
      category: cost?.category ?? '',
      monthly_amount: numberToText(cost?.monthly_amount),
      monthly_hours: numberToText(cost?.monthly_hours),
      position: cost?.position ?? '',
      description: cost?.description ?? '',
      effective_from: cost?.effective_from ?? '',
      effective_to: cost?.effective_to ?? '',
    });
    setErrors({});
  }, [open, cost]);

  const set = (field: Field) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const isLabor = values.category === 'mano_de_obra';
  const amount = parseDecimal(values.monthly_amount ?? '');
  const hours = parseDecimal(values.monthly_hours ?? '');
  const preview =
    amount && !Number.isNaN(amount)
      ? isLabor
        ? hours && !Number.isNaN(hours)
          ? `${formatCOP(amount / hours)} por hora · ${formatCOP(amount / hours / 60)} por minuto`
          : null
        : monthlyVolume
          ? `${formatCOP(amount / monthlyVolume)} por examen (con ${monthlyVolume} exámenes/mes)`
          : 'Configura los exámenes estimados por mes para repartir este costo'
      : null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const e: FieldErrors<Field> = {};
    if (values.name.trim().length < 3) e.name = 'Escribe un nombre (mínimo 3 caracteres)';
    if (!values.category) e.category = 'Selecciona el tipo de costo';
    if (amount == null || Number.isNaN(amount) || amount <= 0) e.monthly_amount = 'Escribe un monto mayor que cero';
    if (isLabor && (hours == null || Number.isNaN(hours) || hours <= 0 || hours > 744))
      e.monthly_hours = 'Escribe las horas laboradas al mes (ej.: 192)';
    if (values.effective_from && values.effective_to && values.effective_to < values.effective_from)
      e.effective_to = 'No puede ser anterior a la fecha de inicio';
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    try {
      await save.mutateAsync({
        name: values.name.trim(),
        category: values.category as OverheadCategory,
        monthly_amount: amount as number,
        monthly_hours: isLabor ? hours : null,
        position: isLabor ? emptyToNull(values.position) : null,
        description: emptyToNull(values.description),
        effective_from: values.effective_from || null,
        effective_to: values.effective_to || null,
      });
      toast.success(cost ? 'Costo actualizado. Los costos por examen se recalcularon.' : 'Costo agregado. Los costos por examen se recalcularon.');
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo guardar el costo'));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={save.isPending}
      title={cost ? 'Editar costo indirecto' : 'Nuevo costo indirecto'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={save.isPending}>
            Cancelar
          </button>
          <button type="submit" form="overhead-form" className="btn-primary" disabled={save.isPending}>
            {save.isPending ? 'Guardando…' : 'Guardar'}
          </button>
        </>
      }
    >
      <form id="overhead-form" onSubmit={handleSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Nombre"
          required
          className="sm:col-span-2"
          value={values.name ?? ''}
          onChange={set('name')}
          error={errors.name}
          placeholder={isLabor ? 'Ej.: Bacterióloga — turno mañana' : 'Ej.: Energía eléctrica'}
        />
        <SelectField
          label="Tipo"
          required
          value={values.category ?? ''}
          onChange={set('category')}
          placeholder="Selecciona…"
          options={(Object.keys(CATEGORY_LABELS) as OverheadCategory[]).map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))}
          error={errors.category}
        />
        <FormField
          label="Monto mensual (COP)"
          required
          inputMode="decimal"
          value={values.monthly_amount ?? ''}
          onChange={set('monthly_amount')}
          error={errors.monthly_amount}
          hint={isLabor ? 'Salario + prestaciones + seguridad social' : undefined}
        />
        {isLabor && (
          <>
            <FormField label="Cargo" value={values.position ?? ''} onChange={set('position')} placeholder="Bacteriólogo(a), Auxiliar…" />
            <FormField
              label="Horas laboradas al mes"
              required
              inputMode="decimal"
              value={values.monthly_hours ?? ''}
              onChange={set('monthly_hours')}
              error={errors.monthly_hours}
              hint="Jornada de 48 h/semana ≈ 192 h/mes"
            />
          </>
        )}
        <FormField label="Vigente desde" type="date" value={values.effective_from ?? ''} onChange={set('effective_from')} hint="Vacío = hoy" />
        <FormField label="Vigente hasta" type="date" value={values.effective_to ?? ''} onChange={set('effective_to')} error={errors.effective_to} hint="Vacío = sin fecha de fin" />
        <FormField label="Descripción" multiline className="sm:col-span-2" value={values.description ?? ''} onChange={set('description')} />
        {preview && <p className="rounded-lg bg-primary-50 px-3 py-2 text-sm text-primary-800 sm:col-span-2">{preview}</p>}
      </form>
    </Modal>
  );
}
