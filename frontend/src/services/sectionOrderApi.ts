/** Cliente para pedidos por sección (migración 016). */
import api from './api';

export type SectionOrderStatus = 'borrador' | 'enviado' | 'revisado' | 'consolidado' | 'cancelado';

export interface SectionOrderLine {
  id: number;
  product_id: number;
  product?: { id: number; name: string; unit?: { symbol: string } };
  suggested_quantity: number | null;
  requested_quantity: number;
  approved_quantity: number | null;
  notes: string | null;
}

export interface SectionOrder {
  id: number;
  number: string;
  period: string;
  section_id: number;
  section?: { id: number; name: string };
  status: SectionOrderStatus;
  notes: string | null;
  review_notes: string | null;
  cancel_reason: string | null;
  created_at: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  consolidated_at: string | null;
  items: SectionOrderLine[];
  created_by_name?: string;
  reviewed_by_name?: string;
}

export interface SectionProductOption {
  id: number;
  name: string;
  unit?: { symbol: string };
  suggested_quantity?: number | null;
}

export interface SectionOption {
  id: number;
  name: string;
}

export const sectionOrderService = {
  list: (params: { period?: string; section_id?: number; status?: SectionOrderStatus } = {}) =>
    api.get<SectionOrder[]>('/section-orders/', { params }),

  get: (id: number) => api.get<SectionOrder>(`/section-orders/${id}`),

  sections: () => api.get<SectionOption[]>('/section-orders/sections'),

  sectionProducts: (sectionId: number) =>
    api.get<SectionProductOption[]>(`/section-orders/sections/${sectionId}/products`),

  create: (data: { period: string; section_id: number; notes?: string | null }) =>
    api.post<SectionOrder>('/section-orders/', data),

  update: (id: number, data: { lines: { product_id: number; requested_quantity: number; notes?: string | null }[]; notes?: string | null }) =>
    api.put<SectionOrder>(`/section-orders/${id}`, data),

  submit: (id: number) => api.post<SectionOrder>(`/section-orders/${id}/submit`),

  review: (id: number, data: { lines: { item_id: number; approved_quantity: number }[]; review_notes?: string | null }) =>
    api.post<SectionOrder>(`/section-orders/${id}/review`, data),

  returnOrder: (id: number, reason: string) =>
    api.post<SectionOrder>(`/section-orders/${id}/return`, { reason }),

  cancel: (id: number, reason: string) =>
    api.post<SectionOrder>(`/section-orders/${id}/cancel`, { reason }),

  consolidate: (orderIds: number[]) =>
    api.post('/section-orders/consolidate', { order_ids: orderIds }),

  download: (id: number) => api.get(`/section-orders/${id}/download`, { responseType: 'blob' }),
};
