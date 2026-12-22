/** Cliente de pedidos a sedes (migración 033). */
import api, { downloadFile } from './api';

export interface SiteLocation {
  id: number;
  name: string;
  address: string | null;
  is_active: boolean;
}

export interface SiteProduct {
  id: number;
  name: string;
  presentation: string | null;
  default_supplier: string | null;
  is_active: boolean;
}

export interface SiteOrderItem {
  id: number;
  site_product_id: number;
  product_name: string;
  presentation: string | null;
  default_supplier?: string | null;
  quantity: number;
  quantity_delivered: number | null;
  notes: string | null;
}

export interface SiteOrder {
  id: number;
  order_number: string;
  site_location_id: number;
  location_name: string;
  year: number;
  month: number;
  status: 'borrador' | 'enviado' | 'entregado' | 'cancelado';
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
  delivered_at: string | null;
  items: SiteOrderItem[];
}

export interface SiteOrderListItem {
  id: number;
  order_number: string;
  location_name: string;
  year: number;
  month: number;
  status: string;
  item_count: number;
  created_at: string;
}

export interface CreateSiteOrderInput {
  site_location_id: number;
  year: number;
  month: number;
  notes?: string;
  items: { site_product_id: number; quantity: number; notes?: string }[];
}

export const siteLocationService = {
  list: () => api.get<SiteLocation[]>('/site-orders/locations'),
  create: (data: { name: string; address?: string }) =>
    api.post<SiteLocation>('/site-orders/locations', data),
};

export const siteProductService = {
  list: (q?: string) => api.get<SiteProduct[]>('/site-orders/products', { params: q ? { q } : {} }),
  create: (data: { name: string; presentation?: string; default_supplier?: string }) =>
    api.post<SiteProduct>('/site-orders/products', data),
  update: (id: number, data: Partial<SiteProduct>) =>
    api.put<SiteProduct>(`/site-orders/products/${id}`, data),
  bulkCreate: (products: { name: string; presentation?: string; default_supplier?: string }[]) =>
    api.post<{ creados: number; existentes: number }>('/site-orders/products/bulk', products),
};

export const siteOrderService = {
  list: (params: { site_location_id?: number; year?: number; month?: number; status?: string } = {}) =>
    api.get<SiteOrderListItem[]>('/site-orders/', { params }),
  get: (id: number) => api.get<SiteOrder>(`/site-orders/${id}`),
  create: (data: CreateSiteOrderInput) => api.post<SiteOrder>('/site-orders/', data),
  send: (id: number) => api.post<SiteOrder>(`/site-orders/${id}/send`),
  deliver: (id: number, entregas: { item_id: number; quantity_delivered: number }[]) =>
    api.post<SiteOrder>(`/site-orders/${id}/deliver`, entregas),
  cancel: (id: number) => api.post<SiteOrder>(`/site-orders/${id}/cancel`),
  remove: (id: number) => api.delete(`/site-orders/${id}`),
  addItems: (id: number, items: { site_product_id: number; quantity: number; notes?: string }[]) =>
    api.post<SiteOrder>(`/site-orders/${id}/items`, items),
  deleteItem: (itemId: number) => api.delete(`/site-orders/items/${itemId}`),
  downloadExcel: (id: number) =>
    downloadFile(`/site-orders/${id}/download`, { format: 'xlsx' }, `pedido_sede_${id}.xlsx`),
  downloadPdf: (id: number) =>
    downloadFile(`/site-orders/${id}/download`, { format: 'pdf' }, `pedido_sede_${id}.pdf`),
};
