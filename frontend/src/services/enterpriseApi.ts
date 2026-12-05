/** Cliente HTTP de los informes de Enterprise: importación, historial, CUPS, PORTAFOLIO y plan de compras. */

import api, { downloadFile } from './api';

import type {
  CupsItem,
  CupsUpdateInput,
  EnterpriseImport,
  EnterpriseImportDetail,
  EnterpriseImportResult,
  EnterprisePreview,
  Portafolio,
  PurchasePlan,
} from '@/types';

const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };

export interface UploadOptions {
  replace?: boolean;
  /** AAAA-MM: solo para hojas planas, que no traen fechas */
  period?: string;
  /** Importar aunque un área no cuadre con su «Total pruebas grupo» */
  acceptMismatch?: boolean;
}

function upload(file: File, confirm: boolean, opts: UploadOptions = {}): FormData {
  const data = new FormData();
  data.append('file', file);
  data.append('confirm', String(confirm));
  data.append('replace', String(opts.replace ?? false));
  data.append('accept_mismatch', String(opts.acceptMismatch ?? false));
  if (opts.period) data.append('period', opts.period);
  return data;
}

export const enterpriseService = {
  preview: (file: File, period?: string) =>
    api.post<EnterprisePreview>('/enterprise/upload', upload(file, false, { period }), MULTIPART),
  import: (file: File, opts: UploadOptions) =>
    api.post<EnterpriseImportResult>('/enterprise/upload', upload(file, true, opts), MULTIPART),
  imports: (params: { year?: number; month?: number; status?: 'procesado' | 'anulado' }) =>
    api.get<EnterpriseImport[]>('/enterprise/imports', { params }),
  detail: (id: number) => api.get<EnterpriseImportDetail>(`/enterprise/imports/${id}`),
  void: (id: number, reason: string) => api.post<EnterpriseImportDetail>(`/enterprise/imports/${id}/void`, { reason }),
  cups: (params: { q?: string; section_id?: number; needs_review?: boolean }) => api.get<CupsItem[]>('/enterprise/cups', { params }),
  updateCups: (id: number, data: CupsUpdateInput) => api.put<CupsItem>(`/enterprise/cups/${id}`, data),
  review: (ids: number[]) => api.post<{ reviewed: number }>('/enterprise/cups/review', { ids }),
  portafolio: (period: string, section_id?: number) =>
    api.get<Portafolio>('/enterprise/statistics/portafolio', { params: { period, section_id } }),
  plan: (period: string, section_id?: number) =>
    api.get<PurchasePlan>('/enterprise/statistics/purchase-plan', { params: { period, section_id } }),
  portafolioXlsx: (period: string, section_id?: number) =>
    downloadFile('/enterprise/statistics/portafolio', { period, section_id, format: 'xlsx' }, `portafolio_${period}.xlsx`),
  planXlsx: (period: string, section_id?: number) =>
    downloadFile('/enterprise/statistics/purchase-plan', { period, section_id, format: 'xlsx' }, `plan_compras_${period}.xlsx`),
};
