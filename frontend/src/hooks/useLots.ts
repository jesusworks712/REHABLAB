import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { lotService } from '@/services/api';
import type { LotInput } from '@/types';

export const lotKeys = {
  all: ['lots'] as const,
  byProduct: (productId: number, includeExpired: boolean) => ['lots', 'product', productId, includeExpired] as const,
};

/** Lotes de un producto en orden FEFO (el que vence primero arriba). */
export function useLots(productId: number, includeExpired = false) {
  return useQuery({
    queryKey: lotKeys.byProduct(productId, includeExpired),
    queryFn: async () => (await lotService.list({ product_id: productId, include_expired: includeExpired })).data,
    enabled: !!productId,
  });
}

/** Entrada de un lote nuevo: refresca lotes, producto (stock), kardex, alertas y dashboard. */
export function useCreateLot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: LotInput) => (await lotService.create(data)).data,
    onSuccess: () => {
      for (const key of [['lots'], ['products'], ['inventory'], ['dashboard']]) {
        qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}
