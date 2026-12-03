import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { ArrowLeft, Loader2, Plus, Save, Trash2, Undo2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useParams } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import Combobox from '@/components/ui/Combobox';
import { useAddRecipeItem, useProcedure, useRemoveRecipeItem, useUpdateRecipeItem } from '@/hooks/useProcedures';
import { useProducts } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { parseDecimal } from '@/lib/forms';
import { formatCOP, formatNumber } from '@/lib/format';
import type { RecipeItem } from '@/types';

/** Fila en edición: `item` es la fila guardada (null si es nueva). */
interface DraftRow {
  key: string;
  item: RecipeItem | null;
  product_id: number;
  product_name: string;
  internal_code: string | null;
  unit: string | null;
  quantity: string;
  is_required: boolean;
}

const fromItem = (i: RecipeItem): DraftRow => ({
  key: `i${i.id}`,
  item: i,
  product_id: i.product_id,
  product_name: i.product_name,
  internal_code: i.internal_code,
  unit: i.unit_abbreviation,
  quantity: String(i.quantity_per_test).replace('.', ','),
  is_required: i.is_required,
});

const qtyOf = (r: DraftRow) => parseDecimal(r.quantity);
const changed = (r: DraftRow) =>
  r.item != null && (qtyOf(r) !== r.item.quantity_per_test || r.is_required !== r.item.is_required);

/** Editor de la receta en página completa: los cambios se acumulan y se guardan juntos. */
export default function RecipeEditorPage() {
  const { id } = useParams();
  const procedureId = Number(id);
  const procedure = useProcedure(procedureId);
  const products = useProducts({ per_page: 200 });
  const add = useAddRecipeItem(procedureId);
  const update = useUpdateRecipeItem();
  const remove = useRemoveRecipeItem();

  const [rows, setRows] = useState<DraftRow[]>([]);
  const [removed, setRemoved] = useState<RecipeItem[]>([]);
  const [picking, setPicking] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const serverItems = procedure.data?.recipe.items;
  const reset = () => {
    setRows((serverItems ?? []).map(fromItem));
    setRemoved([]);
  };
  // Carga inicial y después de guardar (cuando cambian los datos del servidor)
  useEffect(reset, [serverItems]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = removed.length > 0 || rows.some((r) => r.item == null || changed(r));
  const invalid = rows.filter((r) => {
    const q = qtyOf(r);
    return q == null || Number.isNaN(q) || q <= 0;
  });

  const options = useMemo(
    () =>
      (products.data?.data ?? [])
        .filter((p) => !rows.some((r) => r.product_id === p.id))
        .map((p) => ({
          value: p.id,
          label: `${p.name} — ${p.unit?.abbreviation ?? 'sin unidad'}`,
          detail: p.internal_code ?? undefined,
        })),
    [products.data, rows],
  );

  const addRow = (productId: number | null) => {
    const p = products.data?.data.find((x) => x.id === productId);
    if (!p) return;
    // Si se había quitado y se vuelve a agregar, se recupera la fila guardada
    const old = removed.find((i) => i.product_id === p.id);
    if (old) {
      setRemoved((prev) => prev.filter((i) => i.id !== old.id));
      setRows((prev) => [...prev, fromItem(old)]);
    } else {
      setRows((prev) => [
        ...prev,
        { key: `n${p.id}`, item: null, product_id: p.id, product_name: p.name, internal_code: p.internal_code, unit: p.unit?.abbreviation ?? null, quantity: '', is_required: true },
      ]);
    }
    setPicking(null);
  };

  const removeRow = (r: DraftRow) => {
    setRows((prev) => prev.filter((x) => x.key !== r.key));
    if (r.item) setRemoved((prev) => [...prev, r.item as RecipeItem]);
  };

  const patch = (key: string, changes: Partial<DraftRow>) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...changes } : r)));

  const save = async () => {
    if (invalid.length) {
      toast.error(`Escribe una cantidad mayor que cero para: ${invalid.map((r) => r.product_name).join(', ')}`);
      return;
    }
    setSaving(true);
    try {
      for (const i of removed) await remove.mutateAsync(i.id);
      for (const r of rows) {
        const data = { quantity_per_test: qtyOf(r) as number, is_required: r.is_required, notes: r.item?.notes ?? null };
        if (r.item == null) await add.mutateAsync({ ...data, product_id: r.product_id });
        else if (changed(r)) await update.mutateAsync({ id: r.item.id, data });
      }
      toast.success('Receta guardada');
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo guardar la receta completa; revisa los cambios'));
    } finally {
      setSaving(false);
      procedure.refetch();
    }
  };

  if (procedure.isLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary-500" aria-hidden /> Cargando receta…
      </div>
    );
  }
  if (procedure.isError || !procedure.data) {
    return (
      <div className="py-20 text-center text-slate-600">
        No se encontró el procedimiento.{' '}
        <Link to="/procedimientos" className="text-primary-700 hover:underline">
          Volver
        </Link>
      </div>
    );
  }

  const p = procedure.data;
  // Costo: filas guardadas sin cambios usan el subtotal del servidor; las editadas se recalculan con su costo unitario
  const subtotal = (r: DraftRow) => {
    if (!r.item) return null;
    const q = qtyOf(r);
    if (q == null || Number.isNaN(q) || !r.is_required) return 0;
    return q * r.item.unit_cost;
  };
  const total = rows.reduce((s, r) => s + (subtotal(r) ?? 0), 0);
  const hasNew = rows.some((r) => r.item == null);

  return (
    <div className="space-y-6">
      <Link to={`/procedimientos/${p.id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {p.name}
      </Link>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="font-mono text-sm text-slate-500">CUPS {p.cups_code}</p>
          <h1 className="text-2xl font-semibold text-slate-900">Receta de {p.name}</h1>
          <p className="mt-1 text-sm text-slate-500">
            Insumos que se gastan en UN examen, en la unidad de cada producto. Los obligatorios se descuentan con FEFO y suman al costo.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
          {dirty && <Badge tone="warning">Cambios sin guardar</Badge>}
          <button type="button" className="btn-secondary" disabled={!dirty || saving} onClick={reset}>
            <Undo2 className="h-4 w-4" aria-hidden /> Descartar
          </button>
          <button type="button" className="btn-primary" disabled={!dirty || saving} onClick={save}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />} Guardar cambios
          </button>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="relative overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3">Insumo</th>
                <th scope="col" className="px-4 py-3 text-right">Cantidad por prueba</th>
                <th scope="col" className="px-4 py-3">Unidad</th>
                <th scope="col" className="px-4 py-3 text-center">Obligatorio</th>
                <th scope="col" className="px-4 py-3 text-right">Costo unitario</th>
                <th scope="col" className="px-4 py-3 text-right">Subtotal</th>
                <th scope="col" className="px-4 py-3"><span className="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const q = qtyOf(r);
                const bad = q == null || Number.isNaN(q) || q <= 0;
                const sub = subtotal(r);
                return (
                  <tr key={r.key} className={clsx(r.item == null && 'bg-primary-50/40')}>
                    <td className="px-4 py-2">
                      <p className="font-medium text-slate-900">{r.product_name}</p>
                      <p className="text-xs text-slate-500">
                        {r.internal_code ?? ''}
                        {r.item == null && <span className="ml-1 text-primary-700">Nuevo</span>}
                        {r.item && changed(r) && <span className="ml-1 text-warning-700">Modificado</span>}
                      </p>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <input
                        className={clsx('input w-28 text-right tabular-nums', bad && 'border-danger-500')}
                        inputMode="decimal"
                        aria-label={`Cantidad por prueba de ${r.product_name}`}
                        value={r.quantity}
                        placeholder="0"
                        onChange={(e) => patch(r.key, { quantity: e.target.value })}
                      />
                    </td>
                    <td className="px-4 py-2 text-slate-600">{r.unit ?? '—'}</td>
                    <td className="px-4 py-2 text-center">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                        aria-label={`${r.product_name} es obligatorio`}
                        checked={r.is_required}
                        onChange={(e) => patch(r.key, { is_required: e.target.checked })}
                      />
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {r.item == null ? (
                        <span className="text-xs text-slate-400">Al guardar</span>
                      ) : r.item.price_source === 'sin_precio' ? (
                        <span className="text-warning-700">Sin precio</span>
                      ) : (
                        formatCOP(r.item.unit_cost)
                      )}
                    </td>
                    <td className={clsx('px-4 py-2 text-right tabular-nums', !r.is_required && 'text-slate-400 line-through')}>
                      {sub == null ? '—' : formatCOP(sub)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button type="button" className="btn-ghost px-2 py-1 text-xs hover:text-danger-700" onClick={() => removeRow(r)}>
                        <Trash2 className="h-4 w-4" aria-hidden /> Eliminar
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    La receta está vacía. Agrega los insumos que se gastan en cada examen.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="bg-primary-50">
              <tr>
                <td colSpan={5} className="px-4 py-3 text-right font-medium text-primary-900">
                  Total insumos directos por examen{hasNew && ' (sin los insumos nuevos: su costo se calcula al guardar)'}
                </td>
                <td className="px-4 py-3 text-right text-lg font-semibold tabular-nums text-primary-900">{formatCOP(total)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 p-4">
          <div className="w-full max-w-md">
            <Combobox
              label="Agregar insumo"
              value={picking}
              onChange={addRow}
              options={options}
              placeholder={products.isLoading ? 'Cargando productos…' : 'Busca por nombre o código'}
            />
          </div>
          <p className="flex items-center gap-1 pb-2 text-xs text-slate-500">
            <Plus className="h-3.5 w-3.5" aria-hidden /> Al escogerlo se agrega a la tabla; escribe la cantidad y guarda.
          </p>
        </div>
        {removed.length > 0 && (
          <p className="border-t border-slate-200 px-4 py-2 text-xs text-danger-700">
            Se quitarán al guardar: {removed.map((i) => i.product_name).join(', ')} · Cantidades guardadas: {removed.map((i) => formatNumber(i.quantity_per_test)).join(', ')}
          </p>
        )}
      </div>
    </div>
  );
}
