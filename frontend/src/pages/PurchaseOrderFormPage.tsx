import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, ArrowLeft, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import Combobox from '@/components/ui/Combobox';
import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useOrder, useSaveOrder, useSupplier, useSupplierList } from '@/hooks/usePurchasing';
import { useProducts } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import { formatCOP, todayBogota } from '@/lib/format';
import { PageSkeleton } from '@/components/ui/Skeleton';
import ProductQuickModal from '@/components/orders/ProductQuickModal';
import type { Product } from '@/types';

interface Line {
  key: number;
  product_id: number;
  product_name: string;
  unit: string | null;
  quantity: string;
  unit_price: string;
  presentation: string;
  item_tax_rate: string;
}

const PRESENTACIONES = [
  'Frasco',
  'Bolsita',
  'Caja x 25',
  'Caja x 40',
  'Caja x 50',
  'Caja x 100',
  'Litro',
  'Mililitros',
  'Unidad',
  'Kit',
];

let nextKey = 1;

export default function PurchaseOrderFormPage() {
  const { id } = useParams();
  const orderId = id ? Number(id) : undefined;
  const isEdit = orderId !== undefined;
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const order = useOrder(orderId);
  const save = useSaveOrder(orderId);
  const suppliers = useSupplierList({ active: true, per_page: 200 });

  const [supplierId, setSupplierId] = useState<number | null>(search.get('supplier') ? Number(search.get('supplier')) : null);
  const [lines, setLines] = useState<Line[]>([]);
  const [delivery, setDelivery] = useState('');
  const [notes, setNotes] = useState('');
  const [toAdd, setToAdd] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(!isEdit);
  const [productModal, setProductModal] = useState<'new' | number | null>(null);
  const supplier = useSupplier(supplierId ?? undefined);
  // Cuando el proveedor no tiene productos enlazados, mostramos todo el catálogo
  const allProducts = useProducts({ per_page: 500 });
  const hasCatalog = (supplier.data?.products?.length ?? 0) > 0;

  useEffect(() => {
    const o = order.data;
    if (isEdit && o && !loaded) {
      setSupplierId(o.supplier.id);
      setLines(
        o.items.map((i) => ({
          key: nextKey++,
          product_id: i.product_id,
          product_name: i.product_name,
          unit: i.unit,
          quantity: String(i.quantity),
          unit_price: String(i.unit_price),
          presentation: i.presentation ?? '',
          item_tax_rate: String(i.item_tax_rate ?? 0),
        })),
      );
      setDelivery(o.expected_delivery ?? '');
      setNotes(o.notes ?? '');
      setLoaded(true);
    }
  }, [isEdit, order.data, loaded]);

  const catalog = useMemo(() => supplier.data?.products ?? [], [supplier.data]);
  const catalogIds = new Set(catalog.map((p) => p.product_id));

  // Si el proveedor tiene catálogo enlazado usamos ese; si no, todos los productos activos
  const options = useMemo(() => {
    if (hasCatalog) {
      return catalog
        .filter((p) => !lines.some((l) => l.product_id === p.product_id))
        .map((p) => ({ value: p.product_id, label: p.product_name, detail: p.internal_code ?? undefined }));
    }
    const all = allProducts.data?.data ?? [];
    return all
      .filter((p) => !lines.some((l) => l.product_id === p.id))
      .map((p) => ({
        value: p.id,
        label: p.name,
        // detail is fully searchable: section name lets Jair type "quimica", "hemato", etc.
        detail: [p.section?.name, p.internal_code].filter(Boolean).join(' · ') || undefined,
      }));
  }, [hasCatalog, catalog, allProducts.data, lines]);

  const addLine = (productId: number | null) => {
    setToAdd(null);
    if (!productId) return;
    if (hasCatalog) {
      const p = catalog.find((c) => c.product_id === productId);
      if (!p) return;
      setLines((ls) => [
        ...ls,
        { key: nextKey++, product_id: p.product_id, product_name: p.product_name, unit: p.unit, quantity: '', unit_price: p.unit_price != null ? String(p.unit_price) : '', presentation: '', item_tax_rate: '0' },
      ]);
    } else {
      const p = (allProducts.data?.data ?? []).find((x) => x.id === productId);
      if (!p) return;
      setLines((ls) => [
        ...ls,
        { key: nextKey++, product_id: p.id, product_name: p.name, unit: p.unit?.abbreviation ?? null, quantity: '', unit_price: '', presentation: '', item_tax_rate: '0' },
      ]);
    }
    setErrors((e) => ({ ...e, items: '' }));
  };

  const setLine = (key: number, field: 'quantity' | 'unit_price' | 'presentation' | 'item_tax_rate', value: string) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, [field]: value } : l)));

  const handleProductSaved = (product: Product) => {
    allProducts.refetch?.();
    if (productModal === 'new') {
      setLines((ls) => [
        ...ls,
        { key: nextKey++, product_id: product.id, product_name: product.name, unit: product.unit?.abbreviation ?? null, quantity: '', unit_price: '', presentation: product.presentation ?? '', item_tax_rate: '0' },
      ]);
    } else {
      setLines((ls) => ls.map((l) => l.product_id === product.id ? { ...l, product_name: product.name, unit: product.unit?.abbreviation ?? null } : l));
    }
  };

  // Calcula subtotal (sin IVA), IVA total (suma por linea) y total con IVA
  const lineCalc = lines.map((l) => {
    const q = parseDecimal(l.quantity) ?? 0;
    const p = parseDecimal(l.unit_price) ?? 0;
    const lineSubtotal = Number.isNaN(q * p) ? 0 : Math.round(q * p * 100) / 100;
    const lineTax = Math.round(lineSubtotal * Number(l.item_tax_rate) / 100 * 100) / 100;
    return { lineSubtotal, lineTax, lineTotal: lineSubtotal + lineTax };
  });
  const subtotal = lineCalc.reduce((s, c) => s + c.lineSubtotal, 0);
  const tax = lineCalc.reduce((s, c) => s + c.lineTax, 0);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    if (!supplierId) e.supplier = 'Elige el proveedor';
    if (lines.length === 0) e.items = 'Agrega al menos un producto';
    for (const l of lines) {
      const q = parseDecimal(l.quantity);
      const p = parseDecimal(l.unit_price);
      if (q === null || Number.isNaN(q) || q <= 0) e[`q${l.key}`] = 'Cantidad mayor que cero';
      if (p === null || Number.isNaN(p) || p <= 0) e[`p${l.key}`] = 'Precio mayor que cero';
    }
    if (delivery && delivery < todayBogota()) e.delivery = 'No puede ser una fecha pasada';
    // Validar catálogo solo cuando el proveedor sí tiene productos enlazados
    if (hasCatalog) {
      const outside = lines.filter((l) => !catalogIds.has(l.product_id));
      if (outside.length) e.items = `No están en el catálogo de este proveedor: ${outside.map((l) => l.product_name).join(', ')}`;
    }
    setErrors(e);
    if (Object.keys(e).some((k) => e[k])) return;

    try {
      const saved = await save.mutateAsync({
        supplier_id: supplierId as number,
        items: lines.map((l) => ({ product_id: l.product_id, quantity: parseDecimal(l.quantity) as number, unit_price: parseDecimal(l.unit_price) as number, presentation: l.presentation || null, item_tax_rate: Number(l.item_tax_rate) })),
        tax_rate: 0,
        expected_delivery: delivery || null,
        notes: emptyToNull(notes),
      });
      toast.success(isEdit ? 'Borrador actualizado' : `Borrador ${saved.order_number} guardado`);
      navigate(`/orders/${saved.id}`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo guardar el pedido'));
    }
  };

  if (isEdit && order.isLoading) {
    return (
      <PageSkeleton label="Cargando…" />
    );
  }
  if (isEdit && order.data && order.data.status !== 'borrador') {
    return (
      <div className="py-20 text-center">
        <p className="text-slate-700">El pedido {order.data.order_number} ya no está en borrador: no se puede editar.</p>
        <Link to={`/orders/${orderId}`} className="mt-3 inline-block text-primary-600 hover:underline">
          Ver el pedido
        </Link>
      </div>
    );
  }

  const backTo = isEdit ? `/orders/${orderId}` : '/orders';
  const supplierOptions = (suppliers.data?.data ?? []).map((s) => ({ value: s.id, label: `${s.business_name} (${s.code})` }));
  if (isEdit && order.data && !supplierOptions.some((o) => o.value === order.data.supplier.id)) {
    supplierOptions.push({ value: order.data.supplier.id, label: order.data.supplier.business_name });
  }

  return (
    <>
      <Link to={backTo} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Volver
      </Link>
      <PageHeader
        title={isEdit ? `Editar borrador ${order.data?.order_number ?? ''}` : 'Nuevo pedido manual'}
        description="Elige el proveedor y agrega los productos. Si el proveedor no tiene catálogo enlazado, aparecen todos los productos disponibles."
      />

      <form onSubmit={handleSubmit} noValidate className="max-w-5xl space-y-6">
        <section className="card grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
          <SelectField
            label="Proveedor"
            required
            className="sm:col-span-2"
            value={supplierId ?? ''}
            onChange={(v) => {
              setSupplierId(v ? Number(v) : null);
              setErrors((e) => ({ ...e, supplier: '', items: '' }));
            }}
            placeholder="Selecciona el proveedor…"
            options={supplierOptions}
            error={errors.supplier}
          />
          <FormField label="Entrega esperada" type="date" min={todayBogota()} value={delivery} onChange={setDelivery} error={errors.delivery} />
          <FormField label="Notas para el proveedor" multiline className="sm:col-span-2" value={notes} onChange={setNotes} />
        </section>

        <section className="card overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-end">
            <div className="flex flex-1 items-end gap-2">
              <div className="flex-1">
                <Combobox
                  label="Agregar producto del catálogo"
                  value={toAdd}
                  onChange={addLine}
                  options={options}
                  placeholder={
                    !supplierId ? 'Primero elige el proveedor'
                    : (supplier.isLoading || allProducts.isLoading) ? 'Cargando productos…'
                    : allProducts.isError ? 'Error al cargar productos — recarga la página'
                    : `Busca por nombre o sección (${options.length} disponibles)…`
                  }
                />
              </div>
              <button
                type="button"
                className="btn-secondary flex items-center gap-1 whitespace-nowrap text-sm"
                onClick={() => setProductModal('new')}
                title="Crear producto nuevo en el catálogo"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Nuevo producto
              </button>
            </div>
            {supplierId && (
              <Link to={`/suppliers/${supplierId}`} className="btn-ghost text-sm">
                Ver catálogo del proveedor
              </Link>
            )}
          </div>
          {errors.items && (
            <p className="flex items-center gap-2 bg-danger-50 px-4 py-2 text-sm text-danger-700">
              <AlertTriangle className="h-4 w-4" aria-hidden /> {errors.items}
            </p>
          )}
          <div className="relative overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-left">Producto</th>
                  <th className="px-4 py-3 text-left">Presentacion</th>
                  <th className="px-4 py-3 text-right">Cant.</th>
                  <th className="px-4 py-3 text-right">Precio unit.</th>
                  <th className="px-4 py-3 text-center">IVA</th>
                  <th className="px-4 py-3 text-right">Antes IVA</th>
                  <th className="px-4 py-3 text-right">IVA $</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                      Agrega productos con el buscador de arriba
                    </td>
                  </tr>
                ) : (
                  lines.map((l, idx) => {
                    const { lineSubtotal, lineTax, lineTotal } = lineCalc[idx];
                    const outside = hasCatalog && !catalogIds.has(l.product_id);
                    return (
                      <tr key={l.key} className={outside ? 'bg-danger-50/50' : undefined}>
                        <td className="px-4 py-2">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-slate-900">{l.product_name}</span>
                            <button type="button" className="btn-ghost p-0.5 text-slate-400 hover:text-brand" onClick={() => setProductModal(l.product_id)} title={`Editar ${l.product_name}`} aria-label={`Editar ${l.product_name}`}>
                              <Pencil className="h-3 w-3" aria-hidden />
                            </button>
                          </div>
                          {outside && <p className="text-xs text-danger-700">No está en el catálogo de este proveedor</p>}
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex w-44 flex-col gap-1">
                            <select
                              className="input text-sm"
                              value={PRESENTACIONES.includes(l.presentation) ? l.presentation : ''}
                              onChange={(e) => setLine(l.key, 'presentation', e.target.value)}
                              aria-label={`Presentacion de ${l.product_name}`}
                            >
                              <option value="">-- elige --</option>
                              {PRESENTACIONES.map((p) => <option key={p} value={p}>{p}</option>)}
                            </select>
                            <input
                              className="input text-sm"
                              placeholder="O escribe aqui"
                              value={l.presentation}
                              onChange={(e) => setLine(l.key, 'presentation', e.target.value)}
                              aria-label={`Presentacion libre de ${l.product_name}`}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-2">
                          <div className="ml-auto flex w-32 items-center gap-1">
                            <input
                              className={`input text-right ${errors[`q${l.key}`] ? 'input-error' : ''}`}
                              inputMode="decimal"
                              value={l.quantity}
                              onChange={(e) => setLine(l.key, 'quantity', e.target.value)}
                              aria-label={`Cantidad de ${l.product_name}`}
                              aria-invalid={!!errors[`q${l.key}`]}
                            />
                            <span className="w-8 text-xs text-slate-500">{l.unit}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2">
                          <input
                            className={`input ml-auto w-32 text-right ${errors[`p${l.key}`] ? 'input-error' : ''}`}
                            inputMode="decimal"
                            value={l.unit_price}
                            onChange={(e) => setLine(l.key, 'unit_price', e.target.value)}
                            aria-label={`Precio unitario de ${l.product_name}`}
                            aria-invalid={!!errors[`p${l.key}`]}
                          />
                        </td>
                        <td className="px-4 py-2 text-center">
                          <select
                            className="input w-24 text-center text-sm"
                            value={l.item_tax_rate}
                            onChange={(e) => setLine(l.key, 'item_tax_rate', e.target.value)}
                            aria-label={`IVA de ${l.product_name}`}
                          >
                            <option value="0">0 %</option>
                            <option value="5">5 %</option>
                            <option value="19">19 %</option>
                          </select>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-slate-600">{formatCOP(lineSubtotal)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-slate-500 text-sm">{lineTax > 0 ? formatCOP(lineTax) : '—'}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums font-medium">{formatCOP(lineTotal)}</td>
                        <td className="px-4 py-2 text-right">
                          <button type="button" className="btn-ghost px-2 text-danger-700" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`Quitar ${l.product_name}`}>
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {lines.length > 0 && (
                <tfoot className="bg-slate-50 text-sm">
                  <tr>
                    <td colSpan={5} className="px-4 py-2 text-right text-slate-600">Subtotal (sin IVA)</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatCOP(subtotal)}</td>
                    <td />
                  </tr>
                  <tr>
                    <td colSpan={5} className="px-4 py-2 text-right text-slate-600">IVA total</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatCOP(tax)}</td>
                    <td />
                  </tr>
                  <tr className="font-semibold text-slate-900">
                    <td colSpan={5} className="px-4 py-2 text-right">Total con IVA</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatCOP(subtotal + tax)}</td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        <div className="flex justify-end gap-3">
          <Link to={backTo} className="btn-secondary">
            Cancelar
          </Link>
          <button type="submit" className="btn-primary" disabled={save.isPending}>
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
            Guardar borrador
          </button>
        </div>
      </form>
      {productModal !== null && (
        <ProductQuickModal
          productId={productModal === 'new' ? null : productModal}
          onClose={() => setProductModal(null)}
          onSaved={handleProductSaved}
        />
      )}
    </>
  );
}
