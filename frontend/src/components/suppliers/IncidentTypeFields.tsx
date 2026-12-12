import SelectField from '@/components/ui/SelectField';
import { useIncidentTypes } from '@/hooks/usePurchasing';
import type { IncidentCategory } from '@/types';

export const INCIDENT_CATEGORIES: IncidentCategory[] = ['Oportunidad', 'Calidad'];

interface Props {
  category: IncidentCategory | '';
  typeId: string;
  onCategoryChange: (c: IncidentCategory | '') => void;
  onTypeChange: (id: string) => void;
  errors?: { category?: string; type?: string };
  fieldClassName?: string;
  subCriterionClassName?: string;
}

export default function IncidentTypeFields({
  category,
  typeId,
  onCategoryChange,
  onTypeChange,
  errors = {},
  fieldClassName,
  subCriterionClassName,
}: Props) {
  const catalog = useIncidentTypes();
  const types = catalog.data?.find((g) => g.category === category)?.types ?? [];
  const selected = types.find((t) => String(t.id) === typeId);

  return (
    <>
      <SelectField
        label="Categoría"
        required
        className={fieldClassName}
        value={category}
        onChange={(v) => {
          onCategoryChange(v as IncidentCategory | '');
          onTypeChange('');
        }}
        placeholder={catalog.isLoading ? 'Cargando catálogo…' : 'Selecciona…'}
        error={errors.category ?? (catalog.isError ? 'No se pudo cargar el catálogo de incidentes' : undefined)}
        options={INCIDENT_CATEGORIES.map((c) => ({ value: c, label: c }))}
      />
      <SelectField
        label="Sub criterio"
        required
        className={subCriterionClassName ?? fieldClassName}
        value={typeId}
        onChange={onTypeChange}
        placeholder={category ? 'Selecciona…' : 'Primero elige la categoría'}
        error={errors.type}
        hint={selected?.observations ?? undefined}
        options={types.map((t) => ({ value: t.id, label: `${t.code} — ${t.sub_criterion}` }))}
      />
    </>
  );
}
