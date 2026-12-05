/** Cliente de la bodega (migración 014): solicitudes de reactivos y temperaturas de neveras. */
import api, { downloadFile } from './api';
import type {
  DeliverInput,
  Fridge,
  NoticeInput,
  PurchaseInvoice,
  SupplyNotice,
  ReagentRequest,
  RequestInput,
  RequestStatus,
  TemperatureInput,
  TemperatureReading,
  TemperatureSheet,
  TemperatureToday,
} from '@/types';

export const requestService = {
  list: (params: { status?: RequestStatus; mine?: boolean } = {}) => api.get<ReagentRequest[]>('/requests/', { params }),
  get: (id: number) => api.get<ReagentRequest>(`/requests/${id}`),
  pendingCount: () => api.get<{ pending: number }>('/requests/pending-count'),
  create: (data: RequestInput) => api.post<ReagentRequest>('/requests/', data),
  cancel: (id: number) => api.post<ReagentRequest>(`/requests/${id}/cancel`),
  deliver: (id: number, data: DeliverInput) => api.post<ReagentRequest>(`/requests/${id}/deliver`, data),
  reject: (id: number, reason: string) => api.post<ReagentRequest>(`/requests/${id}/reject`, { reason }),
};

export const temperatureService = {
  fridges: () => api.get<Fridge[]>('/temperatures/fridges'),
  sheet: (year: number, month: number) => api.get<TemperatureSheet>('/temperatures/sheet', { params: { year, month } }),
  today: () => api.get<TemperatureToday>('/temperatures/today'),
  create: (data: TemperatureInput) => api.post<TemperatureReading>('/temperatures/', data),
  correct: (id: number, data: { temperature: number; action_taken: string | null; reason: string }) =>
    api.put<TemperatureReading>(`/temperatures/${id}`, data),
};

export const noticeService = {
  list: (params: { box?: 'recibidos' | 'enviados' | 'todos'; status?: 'abierto' | 'atendido' } = {}) =>
    api.get<SupplyNotice[]>('/notices/', { params }),
  openCount: () => api.get<{ open: number; important: number }>('/notices/open-count'),
  create: (data: NoticeInput) => api.post<SupplyNotice>('/notices/', data),
  attend: (id: number, response: string | null) => api.post<SupplyNotice>(`/notices/${id}/attend`, { response }),
  escalate: (id: number, message: string) => api.post<SupplyNotice>(`/notices/${id}/escalate`, { message }),
};

export const invoiceService = {
  list: (orderId?: number) => api.get<PurchaseInvoice[]>('/invoices/', { params: orderId ? { order_id: orderId } : {} }),
  upload: (data: { file: File; order_id?: number | null; invoice_number?: string | null; notes?: string | null }) => {
    const form = new FormData();
    form.append('file', data.file);
    if (data.order_id) form.append('order_id', String(data.order_id));
    if (data.invoice_number) form.append('invoice_number', data.invoice_number);
    if (data.notes) form.append('notes', data.notes);
    return api.post<PurchaseInvoice>('/invoices/', form, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  download: (inv: { id: number; file_name: string }) => downloadFile(`/invoices/${inv.id}/download`, {}, inv.file_name),
};
