/** Cliente de la bodega (migraciones 014–017). */
import api, { downloadFile } from './api';
import type {
  KardexDraft,
  KardexDraftRow,
  KardexImportResult,
  DeliverInput,
  Fridge,
  NoticeInput,
  PurchaseInvoice,
  SupplyNotice,
  ReagentRequest,
  RequestInput,
  RequestStatus,
  SectionArea,
  SectionEnvInput,
  SectionEnvReading,
  SectionEnvSheet,
  SectionEnvToday,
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

export const sectionEnvService = {
  sections: () => api.get<SectionArea[]>('/temperatures/sections'),
  sheet: (year: number, month: number) => api.get<SectionEnvSheet>('/temperatures/sections/sheet', { params: { year, month } }),
  today: () => api.get<SectionEnvToday>('/temperatures/sections/today'),
  create: (data: SectionEnvInput) => api.post<SectionEnvReading>('/temperatures/sections/', data),
  correct: (id: number, data: { temperature: number | null; humidity: number | null; action_taken: string | null; reason: string }) =>
    api.put<SectionEnvReading>(`/temperatures/sections/${id}`, data),
};

export const noticeService = {
  list: (params: { box?: 'recibidos' | 'enviados' | 'todos'; status?: 'abierto' | 'atendido' } = {}) =>
    api.get<SupplyNotice[]>('/notices/', { params }),
  openCount: () => api.get<{ open: number; important: number }>('/notices/open-count'),
  create: (data: NoticeInput) => api.post<SupplyNotice>('/notices/', data),
  attend: (id: number, response: string | null) => api.post<SupplyNotice>(`/notices/${id}/attend`, { response }),
  escalate: (id: number, message: string) => api.post<SupplyNotice>(`/notices/${id}/escalate`, { message }),
  sendInvoice: (invoiceId: number, bacteriologoId: string) =>
    api.post<SupplyNotice>('/notices/send-invoice', { invoice_id: invoiceId, bacteriologo_id: bacteriologoId }),
};

export const kardexBodegaService = {
  getDraft: (period: string) =>
    api.get<KardexDraft>('/bulk/warehouse-kardex/draft', { params: { period } }),
  saveDraft: (period: string, rows: KardexDraftRow[]) =>
    api.put<KardexDraft>('/bulk/warehouse-kardex/draft', { period, rows }),
  preview: (period: string, replace: boolean) =>
    api.post<KardexImportResult>(`/bulk/warehouse-kardex/draft-import`, null, {
      params: { period, confirm: false, replace },
    }),
  importDraft: (period: string, replace: boolean) =>
    api.post<KardexImportResult>(`/bulk/warehouse-kardex/draft-import`, null, {
      params: { period, confirm: true, replace },
    }),
  uploadExcel: (file: File, period: string, confirm: boolean, replace: boolean) => {
    const form = new FormData();
    form.append('file', file);
    form.append('confirm', String(confirm));
    form.append('replace', String(replace));
    form.append('period', period);
    return api.post<KardexImportResult>('/bulk/warehouse-kardex', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  exportExcel: (period: string) =>
    downloadFile('/bulk/warehouse-kardex/export', { period }, `Kardex_Bodega_${period}.xlsx`),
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
