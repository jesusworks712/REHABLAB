import SelectField from '@/components/ui/SelectField';
import { useIncidentTypes } from '@/hooks/usePurchasing';
import type { SkylabCategory } from '@/types';

/** Categorías que se registran como incidente (PROV0000 "Ninguno" no es un incidente). */
export const SKYLAB_CATEGORIES: SkylabCategory[] = ['Oportunidad', 'Calidad'];

interface Props {
  category: SkylabCategory | '';
  typeId: string;
  onCategoryChange: (c: SkylabCategory | '') => void;
  onTypeChange: (id: string) => void;
  errors?: { category?: string; type?: string };
  /** Clase de cada campo (p. ej. para ocupar columnas en una grilla) */
  fieldClassName?: string;
  subCriterionClassName?: string;
}

/**
 * Tipo de incidente del catálogo oficial de SKYLAB: primero la categoría (Oportunidad / Calidad) y
 * luego el sub criterio, mostrado como "PROV8000 — Oportunidad en la entrega del pedido solicitado".
 */
export default function SkylabTypeFields({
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
          onCategoryChange(v as SkylabCategory | '');
          onTypeChange('');
        }}
        placeholder={catalog.isLoading ? 'Cargando catálogo…' : 'Selecciona…'}
        error={errors.category ?? (catalog.isError ? 'No se pudo cargar el catálogo SKYLAB' : undefined)}
        options={SKYLAB_CATEGORIES.map((c) => ({ value: c, label: c }))}
      />
      <SelectField
        label="Sub criterio (SKYLAB)"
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
