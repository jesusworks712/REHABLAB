import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { catalogService, productService } from '@/services/api';
import type { ProductInput, ProductListParams } from '@/types';

export const productKeys = {
  all: ['products'] as const,
  list: (params: ProductListParams) => ['products', 'list', params] as const,
  detail: (id: number) => ['products', 'detail', id] as const,
  recipes: (id: number) => ['products', 'recipes', id] as const,
};

// Catálogos casi estáticos: se cachean una hora
const STATIC = { staleTime: 60 * 60 * 1000 };

export function useProducts(params: ProductListParams) {
  return useQuery({
    queryKey: productKeys.list(params),
    queryFn: async () => (await productService.list(params)).data,
    placeholderData: keepPreviousData,
  });
}

export function useProduct(id: number | undefined) {
  return useQuery({
    queryKey: productKeys.detail(id ?? 0),
    queryFn: async () => (await productService.get(id as number)).data,
    enabled: !!id,
  });
}

export function useProductRecipes(id: number, enabled = true) {
  return useQuery({
    queryKey: productKeys.recipes(id),
    queryFn: async () => (await productService.recipes(id)).data,
    enabled,
  });
}

export function useCreateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: ProductInput) => (await productService.create(data)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: productKeys.all });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useUpdateProduct(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: ProductInput) => (await productService.update(id, data)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: productKeys.all });
      qc.invalidateQueries({ queryKey: ['inventory', 'stock'] });
    },
  });
}

export function useDeleteProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      await productService.remove(id);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: productKeys.all });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

// --- Catálogos para filtros y formularios ---

export function useSections() {
  return useQuery({
    queryKey: ['catalogs', 'sections'],
    queryFn: async () => (await productService.sections()).data,
    ...STATIC,
  });
}

export function useUnits() {
  return useQuery({ queryKey: ['catalogs', 'units'], queryFn: async () => (await catalogService.units()).data, ...STATIC });
}

export function useWarehouses() {
  return useQuery({
    queryKey: ['catalogs', 'warehouses'],
    queryFn: async () => (await catalogService.warehouses()).data,
    ...STATIC,
  });
}

export function useSuppliers() {
  return useQuery({
    queryKey: ['catalogs', 'suppliers'],
    queryFn: async () => (await catalogService.suppliers()).data,
    ...STATIC,
  });
}

/** Lista corta de productos para selects (filtros de movimientos). */
export function useProductOptions() {
  return useQuery({
    queryKey: ['products', 'options'],
    queryFn: async () => (await productService.list({ per_page: 200 })).data.data,
    staleTime: 5 * 60 * 1000,
  });
}
