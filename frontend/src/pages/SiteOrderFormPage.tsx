import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Pencil, Plus, PlusCircle, Search, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';

import PageHeader from '@/components/ui/PageHeader';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { getErrorMessage } from '@/lib/errors';
import { siteOrderService, siteLocationService, siteProductService } from '@/services/siteOrderApi';
import type { SiteProduct, CreateSiteOrderInput } from '@/services/siteOrderApi';

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

interface SelectedItem {
  product: SiteProduct;
  quantity: number;
  notes: string;
}

interface ProductForm {
  name: string;
  presentation: string;
  default_supplier: string;
}

export default function SiteOrderFormPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();

  const now = new Date();
  const [sedeId, setSedeId] = useState<number | ''>('');
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Map<number, SelectedItem>>(new Map());

  const locations = useQuery({
    queryKey: ['site-locations'],
    queryFn: () => siteLocationService.list().then(r => r.data),
  });

  const products = useQuery({
    queryKey: ['site-products'],
    queryFn: () => siteProductService.list().then(r => r.data),
  });

  const filtered = useMemo(() => {
    if (!products.data) return [];
    if (!search.trim()) return products.data;
    const q = search.toLowerCase();
    return products.data.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.presentation && p.presentation.toLowerCase().includes(q)) ||
      (p.default_supplier && p.default_supplier.toLowerCase().includes(q))
    );
  }, [products.data, search]);

  const toggleProduct = useCallback((product: SiteProduct) => {
    setSelected(prev => {
      const next = new Map(prev);
      if (next.has(product.id)) {
        next.delete(product.id);
      } else {
        next.set(product.id, { product, quantity: 1, notes: '' });
      }
      return next;
    });
  }, []);

  const updateQuantity = useCallback((productId: number, delta: number) => {
    setSelected(prev => {
      const next = new Map(prev);
      const item = next.get(productId);
      if (item) {
        const newQty = Math.max(1, item.quantity + delta);
        next.set(productId, { ...item, quantity: newQty });
      }
      return next;
    });
  }, []);

  const setQuantity = useCallback((productId: number, qty: number) => {
    setSelected(prev => {
      const next = new Map(prev);
      const item = next.get(productId);
      if (item) {
        next.set(productId, { ...item, quantity: Math.max(1, qty) });
      }
      return next;
    });
  }, []);

  const create = useMutation({
    mutationFn: (data: CreateSiteOrderInput) => siteOrderService.create(data),
    onSuccess: (r) => {
      toast.success(`Pedido ${r.data.order_number} creado`);
      qc.invalidateQueries({ queryKey: ['site-orders'] });
      navigate(`/pedidos-sedes/${r.data.id}`);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  // ── Modal de producto ──
  const [productModal, setProductModal] = useState<{ mode: 'create' | 'edit'; product?: SiteProduct } | null>(null);
  const [form, setForm] = useState<ProductForm>({ name: '', presentation: '', default_supplier: '' });

  const openCreate = () => {
    setForm({ name: search.trim(), presentation: '', default_supplier: '' });
    setProductModal({ mode: 'create' });
  };

  const openEdit = (p: SiteProduct) => {
    setForm({ name: p.name, presentation: p.presentation ?? '', default_supplier: p.default_supplier ?? '' });
    setProductModal({ mode: 'edit', product: p });
  };

  const closeModal = () => setProductModal(null);

  const createProduct = useMutation({
    mutationFn: (data: { name: string; presentation?: string; default_supplier?: string }) =>
      siteProductService.create(data),
    onSuccess: (r) => {
      toast.success(`Producto «${r.data.name}» creado`);
      qc.invalidateQueries({ queryKey: ['site-products'] });
      closeModal();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const updateProduct = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<SiteProduct> }) =>
      siteProductService.update(id, data),
    onSuccess: (r) => {
      toast.success(`Producto «${r.data.name}» actualizado`);
      qc.invalidateQueries({ queryKey: ['site-products'] });
      setSelected(prev => {
        const next = new Map(prev);
        const item = next.get(r.data.id);
        if (item) next.set(r.data.id, { ...item, product: r.data });
        return next;
      });
      closeModal();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const handleProductSubmit = () => {
    const name = form.name.trim();
    if (!name) { toast.error('El nombre es obligatorio'); return; }
    const payload = {
      name,
      presentation: form.presentation.trim() || undefined,
      default_supplier: form.default_supplier.trim() || undefined,
    };
    if (productModal?.mode === 'edit' && productModal.product) {
      updateProduct.mutate({ id: productModal.product.id, data: payload });
    } else {
      createProduct.mutate(payload);
    }
  };

  const handleSubmit = () => {
    if (!sedeId) { toast.error('Selecciona una sede'); return; }
    if (selected.size === 0) { toast.error('Agrega al menos un producto'); return; }

    create.mutate({
      site_location_id: sedeId as number,
      year,
      month,
      notes: notes || undefined,
      items: Array.from(selected.values()).map(item => ({
        site_product_id: item.product.id,
        quantity: item.quantity,
        notes: item.notes || undefined,
      })),
    });
  };

  const selectedItems = Array.from(selected.values());

  return (
    <div className="space-y-6">
      <PageHeader title="Nuevo pedido a sede" description="Selecciona la sede, el período y los productos" />

      <div className="rounded-xl border border-line bg-white p-5 shadow-sm">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-sm font-medium text-ink">Sede</label>
            <select
              value={sedeId}
              onChange={(e) => setSedeId(e.target.value ? Number(e.target.value) : '')}
              className="w-full rounded-lg border border-line px-3 py-2 text-sm"
            >
              <option value="">Seleccionar sede...</option>
              {locations.data?.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-ink">Mes</label>
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="w-full rounded-lg border border-line px-3 py-2 text-sm"
            >
              {MESES.map((m, i) => (
                <option key={i} value={i + 1}>{m}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-ink">Año</label>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="w-full rounded-lg border border-line px-3 py-2 text-sm"
            >
              {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-4">
          <label className="mb-1 block text-sm font-medium text-ink">Observaciones</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className="w-full rounded-lg border border-line px-3 py-2 text-sm"
            placeholder="Notas adicionales (opcional)"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Catálogo */}
        <div className="rounded-xl border border-line bg-white shadow-sm">
          <div className="border-b border-line p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-ink">Catálogo de productos</h3>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1 rounded-lg border border-accent px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent hover:text-white transition-colors"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Nuevo producto
              </button>
            </div>
            <div className="relative mt-2">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar producto..."
                className="w-full rounded-lg border border-line py-2 pl-9 pr-3 text-sm"
              />
            </div>
          </div>
          <div className="max-h-[500px] overflow-y-auto">
            {products.isLoading ? (
              <div className="p-4"><SkeletonRows columns={3} rows={8} /></div>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-canvas text-left">
                  <tr>
                    <th className="px-4 py-2 w-8"></th>
                    <th className="px-4 py-2 font-medium text-muted">Producto</th>
                    <th className="px-4 py-2 font-medium text-muted">Presentación</th>
                    <th className="px-4 py-2 w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(p => {
                    const isSelected = selected.has(p.id);
                    return (
                      <tr
                        key={p.id}
                        onClick={() => toggleProduct(p)}
                        className={`cursor-pointer border-b border-line transition-colors ${
                          isSelected ? 'bg-blue-50' : 'hover:bg-canvas'
                        }`}
                      >
                        <td className="px-4 py-2">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            readOnly
                            className="rounded border-line"
                          />
                        </td>
                        <td className="px-4 py-2 font-medium">{p.name}</td>
                        <td className="px-4 py-2 text-muted">{p.presentation ?? '-'}</td>
                        <td className="px-4 py-2">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openEdit(p); }}
                            className="rounded p-1 text-muted hover:text-accent"
                            title="Editar producto"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-muted">
                        <p>No se encontraron productos</p>
                        <button
                          type="button"
                          onClick={openCreate}
                          className="mt-2 inline-flex items-center gap-1 text-accent hover:underline text-sm"
                        >
                          <PlusCircle className="h-4 w-4" />
                          Crear «{search.trim() || 'nuevo producto'}»
                        </button>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
          <div className="border-t border-line px-4 py-2 text-xs text-muted">
            {products.data?.length ?? 0} productos en el catálogo · {filtered.length} mostrados
          </div>
        </div>

        {/* Seleccionados */}
        <div className="rounded-xl border border-line bg-white shadow-sm">
          <div className="border-b border-line p-4">
            <h3 className="text-base font-semibold text-ink">
              Productos seleccionados ({selected.size})
            </h3>
          </div>
          <div className="max-h-[500px] overflow-y-auto">
            {selectedItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-muted">
                <Plus className="mb-2 h-8 w-8" />
                <p>Selecciona productos del catálogo</p>
              </div>
            ) : (
              <div className="divide-y divide-line">
                {selectedItems.map(item => (
                  <div key={item.product.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-ink truncate">{item.product.name}</p>
                      <p className="text-xs text-muted">{item.product.presentation ?? '-'}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.product.id, -1)}
                        className="rounded p-1 text-muted hover:bg-canvas hover:text-ink"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        value={item.quantity}
                        onChange={(e) => setQuantity(item.product.id, parseInt(e.target.value) || 1)}
                        className="w-14 rounded border border-line px-2 py-1 text-center text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.product.id, 1)}
                        className="rounded p-1 text-muted hover:bg-canvas hover:text-ink"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleProduct(item.product)}
                      className="rounded p-1 text-muted hover:text-red-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          {selectedItems.length > 0 && (
            <div className="border-t border-line p-4">
              <button
                type="button"
                onClick={handleSubmit}
                disabled={create.isPending || !sedeId}
                className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {create.isPending ? 'Creando pedido...' : `Crear pedido (${selected.size} productos)`}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Modal crear/editar producto */}
      {productModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-ink">
                {productModal.mode === 'create' ? 'Nuevo producto' : 'Editar producto'}
              </h3>
              <button type="button" onClick={closeModal} className="rounded p-1 text-muted hover:text-ink">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-sm font-medium text-ink">Nombre *</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                  placeholder="Nombre del producto"
                  autoFocus
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-ink">Presentación</label>
                <input
                  type="text"
                  value={form.presentation}
                  onChange={(e) => setForm(f => ({ ...f, presentation: e.target.value }))}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                  placeholder="Ej: CAJA X 4 UND, UNIDAD, FRASCO"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-ink">Proveedor</label>
                <input
                  type="text"
                  value={form.default_supplier}
                  onChange={(e) => setForm(f => ({ ...f, default_supplier: e.target.value }))}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                  placeholder="Nombre del proveedor (opcional)"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeModal}
                className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-canvas"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleProductSubmit}
                disabled={createProduct.isPending || updateProduct.isPending}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {(createProduct.isPending || updateProduct.isPending) ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
