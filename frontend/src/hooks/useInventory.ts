import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { inventoryService } from '@/services/api';
import type { KardexParams, MovementInput } from '@/types';

export function useMovements(params: KardexParams) {
  return useQuery({
    queryKey: ['inventory', 'movements', params],
    queryFn: async () => (await inventoryService.movements(params)).data,
    placeholderData: keepPreviousData,
  });
}

export function useKardex(productId: number, params: Omit<KardexParams, 'product_id' | 'movement_type'>, enabled = true) {
  return useQuery({
    queryKey: ['inventory', 'kardex', productId, params],
    queryFn: async () => (await inventoryService.kardex(productId, params)).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCurrentStock(enabled = true) {
  return useQuery({
    queryKey: ['inventory', 'stock'],
    queryFn: async () => (await inventoryService.stock()).data,
    enabled,
  });
}

/** Salida FEFO o ajuste. Refresca todo lo que depende del stock. */
export function useCreateMovement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: MovementInput) => (await inventoryService.createMovement(data)).data,
    onSuccess: () => {
      for (const key of [['inventory'], ['lots'], ['products'], ['dashboard']]) {
        qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}
