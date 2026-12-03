/** Proveedores, pedidos de compra y auditoría. */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { auditService, catalogService, purchaseOrderService, supplierService } from '@/services/api';
import type {
  AuditParams,
  IncidentInput,
  OrderInput,
  OrderListParams,
  ReceiveInput,
  SupplierInput,
  SupplierProductInput,
} from '@/types';

function useInvalidatePurchasing() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['suppliers'] }),
      qc.invalidateQueries({ queryKey: ['orders'] }),
      qc.invalidateQueries({ queryKey: ['audit'] }),
      qc.invalidateQueries({ queryKey: ['catalogs', 'suppliers'] }),
    ]);
}

// --- Proveedores ---

export function useSupplierList(params: { search?: string; active?: boolean | ''; page?: number; per_page?: number }, enabled = true) {
  return useQuery({
    queryKey: ['suppliers', 'list', params],
    queryFn: async () => (await supplierService.list({ per_page: 25, ...params })).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSupplier(id: number | undefined) {
  return useQuery({
    queryKey: ['suppliers', 'detail', id ?? 0],
    queryFn: async () => (await supplierService.get(id as number)).data,
    enabled: !!id,
  });
}

export function useSaveSupplier(id?: number) {
  const invalidate = useInvalidatePurchasing();
  return useMutation({
    mutationFn: async (data: SupplierInput) =>
      (id ? await supplierService.update(id, data) : await supplierService.create(data)).data,
    onSuccess: invalidate,
  });
}

export function useSupplierProduct(supplierId: number) {
  const invalidate = useInvalidatePurchasing();
  const add = useMutation({
    mutationFn: async (data: SupplierProductInput) => (await supplierService.addProduct(supplierId, data)).data,
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: async (productId: number) => supplierService.removeProduct(supplierId, productId),
    onSuccess: invalidate,
  });
  return { add, remove };
}

/** Catálogo SKYLAB de tipos de incidente (casi nunca cambia). */
export function useIncidentTypes() {
  return useQuery({
    queryKey: ['catalogs', 'incident-types'],
    queryFn: async () => (await catalogService.incidentTypes()).data,
    staleTime: 60 * 60 * 1000,
  });
}

export function useReportIncident() {
  const invalidate = useInvalidatePurchasing();
  return useMutation({
    mutationFn: async ({ supplierId, data }: { supplierId: number; data: IncidentInput }) =>
      (await supplierService.reportIncident(supplierId, data)).data,
    onSuccess: invalidate,
  });
}

export function useResolveIncident(supplierId: number) {
  const invalidate = useInvalidatePurchasing();
  return useMutation({
    mutationFn: async ({ incidentId, resolution }: { incidentId: number; resolution: string }) =>
      (await supplierService.updateIncident(supplierId, incidentId, { resolution, resolved: true })).data,
    onSuccess: invalidate,
  });
}

// --- Pedidos ---

export function useOrders(params: OrderListParams, enabled = true) {
  return useQuery({
    queryKey: ['orders', 'list', params],
    queryFn: async () => (await purchaseOrderService.list({ per_page: 25, ...params })).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useOrder(id: number | undefined) {
  return useQuery({
    queryKey: ['orders', 'detail', id ?? 0],
    queryFn: async () => (await purchaseOrderService.get(id as number)).data,
    enabled: !!id,
  });
}

export function useSaveOrder(id?: number) {
  const invalidate = useInvalidatePurchasing();
  return useMutation({
    mutationFn: async (data: OrderInput) =>
      (id ? await purchaseOrderService.update(id, data) : await purchaseOrderService.create(data)).data,
    onSuccess: invalidate,
  });
}

export function useGenerateOrders() {
  const invalidate = useInvalidatePurchasing();
  return useMutation({
    mutationFn: async () => (await purchaseOrderService.generate()).data,
    onSuccess: invalidate,
  });
}

type Action = { type: 'submit' | 'approve' | 'send' } | { type: 'reject' | 'cancel'; reason: string } | { type: 'receive'; data: ReceiveInput };

/** Cambios de estado del pedido (enviar, aprobar, rechazar, cancelar, recibir). */
export function useOrderAction(id: number) {
  const qc = useQueryClient();
  const invalidate = useInvalidatePurchasing();
  return useMutation({
    mutationFn: async (action: Action) => {
      switch (action.type) {
        case 'submit':
          return (await purchaseOrderService.submit(id)).data;
        case 'approve':
          return (await purchaseOrderService.approve(id)).data;
        case 'send':
          return (await purchaseOrderService.markSent(id)).data;
        case 'reject':
          return (await purchaseOrderService.reject(id, action.reason)).data;
        case 'cancel':
          return (await purchaseOrderService.cancel(id, action.reason)).data;
        case 'receive':
          return (await purchaseOrderService.receive(id, action.data)).data;
      }
    },
    onSuccess: async (_data, action) => {
      await invalidate();
      if (action.type === 'receive') {
        // Lotes, stock y alertas cambian con la recepción
        await Promise.all(
          ['products', 'lots', 'inventory', 'alerts', 'dashboard', 'reports'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
        );
      }
    },
  });
}

// --- Auditoría ---

export function useAudit(params: AuditParams, enabled = true) {
  return useQuery({
    queryKey: ['audit', 'list', params],
    queryFn: async () => (await auditService.list(params)).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useAuditUsers(enabled = true) {
  return useQuery({
    queryKey: ['audit', 'users'],
    queryFn: async () => (await auditService.users()).data,
    staleTime: 5 * 60_000,
    enabled,
  });
}
