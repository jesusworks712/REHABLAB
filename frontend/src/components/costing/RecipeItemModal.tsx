import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
import { useAddRecipeItem, useUpdateRecipeItem } from '@/hooks/useProcedures';
import { useProducts } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import type { RecipeItem } from '@/types';

interface RecipeItemModalProps {
  open: boolean;
  onClose: () => void;
  procedureId: number;
  /** Si viene, se edita ese insumo; si no, se agrega uno nuevo */
  item: RecipeItem | null;
  /** Productos que ya están en la receta (para no ofrecerlos de nuevo) */
  existingProductIds: number[];
}

export default function RecipeItemModal({ open, onClose, procedureId, item, existingProductIds }: RecipeItemModalProps) {
  const [search, setSearch] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [required, setRequired] = useState(true);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{ product?: string; quantity?: string }>({});

  const add = useAddRecipeItem(procedureId);
  const update = useUpdateRecipeItem();
  const saving = add.isPending || update.isPending;
  const products = useProducts({ search: search || undefined, per_page: 30 });

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setProductId('');
    setQuantity(item ? String(item.quantity_per_test) : '');
    setRequired(item?.is_required ?? true);
    setNotes(item?.notes ?? '');
    setErrors({});
  }, [open, item]);

  const options = (products.data?.data ?? [])
    .filter((p) => !existingProductIds.includes(p.id))
    .map((p) => ({
      value: p.id,
      label: `${p.name}${p.internal_code ? ` (${p.internal_code})` : ''} — ${p.unit?.abbreviation ?? 'sin unidad'}`,
    }));
  const selected = products.data?.data.find((p) => String(p.id) === productId);
  const unit = item ? item.unit_abbreviation : selected?.unit?.abbreviation;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const qty = parseDecimal(quantity);
    const e: typeof errors = {};
    if (!item && !productId) e.product = 'Selecciona el insumo';
    if (qty == null || Number.isNaN(qty) || qty <= 0) e.quantity = 'Escribe una cantidad mayor que cero';
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    const data = { quantity_per_test: qty as number, is_required: required, notes: emptyToNull(notes) };
    try {
      if (item) {
        await update.mutateAsync({ id: item.id, data });
        toast.success('Insumo actualizado');
      } else {
        await add.mutateAsync({ ...data, product_id: Number(productId) });
        toast.success('Insumo agregado a la receta');
      }
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo guardar el insumo'));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={saving}
      title={item ? 'Editar insumo de la receta' : 'Agregar insumo a la receta'}
      description={item ? item.product_name : 'Cantidad que se gasta en UN examen, en la unidad del producto'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" form="recipe-item-form" className="btn-primary" disabled={saving}>
            {saving ? 'Guardando…' : item ? 'Guardar' : 'Agregar'}
          </button>
        </>
      }
    >
      <form id="recipe-item-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        {!item && (
          <div className="space-y-2">
            <SearchInput value={search} onChange={setSearch} placeholder="Buscar insumo por nombre o código…" label="Buscar insumo" />
            <SelectField
              label="Insumo"
              required
              value={productId}
              onChange={(v) => {
                setProductId(v);
                setErrors((prev) => ({ ...prev, product: undefined }));
              }}
              placeholder={products.isFetching ? 'Buscando…' : options.length ? 'Selecciona…' : 'Sin resultados'}
              options={options}
              error={errors.product}
              size={Math.min(6, Math.max(2, options.length + 1))}
            />
          </div>
        )}
        <FormField
          label={`Cantidad por examen${unit ? ` (${unit})` : ''}`}
          required
          inputMode="decimal"
          value={quantity}
          onChange={(v) => {
            setQuantity(v);
            setErrors((prev) => ({ ...prev, quantity: undefined }));
          }}
          error={errors.quantity}
          hint="Ej.: 0,5 si se usa medio mililitro por prueba"
        />
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary-600 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
            checked={required}
            onChange={(e) => setRequired(e.target.checked)}
          />
          <span>
            Obligatorio
            <span className="block text-xs text-slate-500">
              Los obligatorios se descuentan del inventario y suman al costo en cada examen.
            </span>
          </span>
        </label>
        <FormField label="Notas" value={notes} onChange={setNotes} />
      </form>
    </Modal>
  );
}
