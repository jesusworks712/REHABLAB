import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { contractService, procedureService } from '@/services/api';
import type { ProcedureInput, RecipeItemInput } from '@/types';

export function useProcedures(params: { search?: string; page?: number; per_page?: number }) {
  return useQuery({
    queryKey: ['procedures', 'list', params],
    queryFn: async () => (await procedureService.list(params)).data,
    placeholderData: keepPreviousData,
  });
}

export function useProcedure(id: number | undefined) {
  return useQuery({
    queryKey: ['procedures', 'detail', id ?? 0],
    queryFn: async () => (await procedureService.get(id as number)).data,
    enabled: !!id,
  });
}

export function useProcedureCost(id: number, enabled = true) {
  return useQuery({
    queryKey: ['procedures', 'cost', id],
    queryFn: async () => (await procedureService.cost(id)).data,
    enabled,
  });
}

/** Cualquier cambio en procedimientos o recetas cambia costos: refrescar todo el módulo. */
function useInvalidateCosting() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['procedures'] });
    qc.invalidateQueries({ queryKey: ['products', 'recipes'] });
  };
}

export function useSaveProcedure(id?: number) {
  const invalidate = useInvalidateCosting();
  return useMutation({
    mutationFn: async (data: ProcedureInput) =>
      (id ? await procedureService.update(id, data) : await procedureService.create(data)).data,
    onSuccess: invalidate,
  });
}

export function useAddRecipeItem(procedureId: number) {
  const invalidate = useInvalidateCosting();
  return useMutation({
    mutationFn: async (data: RecipeItemInput & { product_id: number }) =>
      (await procedureService.addRecipeItem(procedureId, data)).data,
    onSuccess: invalidate,
  });
}

export function useUpdateRecipeItem() {
  const invalidate = useInvalidateCosting();
  return useMutation({
    mutationFn: async ({ id, data }: { id: number; data: RecipeItemInput }) =>
      (await procedureService.updateRecipeItem(id, data)).data,
    onSuccess: invalidate,
  });
}

export function useRemoveRecipeItem() {
  const invalidate = useInvalidateCosting();
  return useMutation({
    mutationFn: async (id: number) => {
      await procedureService.removeRecipeItem(id);
    },
    onSuccess: invalidate,
  });
}

export function useActiveContracts(enabled = true) {
  return useQuery({
    queryKey: ['contracts', 'active'],
    queryFn: async () => (await contractService.list({ status: 'activo', per_page: 200 })).data.data,
    staleTime: 5 * 60 * 1000,
    enabled,
  });
}
