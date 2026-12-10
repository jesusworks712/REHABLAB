/** Cliente para reactivovigilancia (migración 016). */
import api from './api';

export type VigilanceStatus = 'abierto' | 'en_analisis' | 'reportado' | 'cerrado';
export type EventKind = 'incidente' | 'evento_adverso' | 'falla_calidad';
export type EventSeverity = 'no_serio' | 'serio';

export interface VigilanceEvent {
  id: number;
  code: string;
  event_date: string;
  product_id: number | null;
  product_name: string | null;
  product?: { id: number; name: string } | null;
  lot_id: number | null;
  lot_number: string | null;
  expiry_date: string | null;
  invima_registry: string | null;
  brand: string | null;
  supplier_id: number | null;
  supplier?: { id: number; business_name: string } | null;
  section_id: number | null;
  section?: { id: number; name: string } | null;
  event_kind: EventKind;
  severity: EventSeverity;
  status: VigilanceStatus;
  description: string;
  affected_results: boolean;
  actions_taken: string | null;
  analysis: string | null;
  reported_invima_at: string | null;
  invima_reference: string | null;
  reported_secretaria_at: string | null;
  secretaria_reference: string | null;
  created_at: string;
  created_by_name?: string;
  can_manage?: boolean;
}

export interface VigilanceListResponse {
  items: VigilanceEvent[];
  total: number;
  can_manage: boolean;
}

export interface VigilanceEventCreate {
  event_date: string;
  product_id?: number | null;
  product_name?: string | null;
  lot_id?: number | null;
  lot_number?: string | null;
  expiry_date?: string | null;
  invima_registry?: string | null;
  brand?: string | null;
  supplier_id?: number | null;
  section_id?: number | null;
  event_kind: EventKind;
  severity: EventSeverity;
  description: string;
  affected_results?: boolean;
  actions_taken?: string | null;
}

export interface VigilanceEventUpdate {
  status?: VigilanceStatus;
  severity?: EventSeverity;
  analysis?: string | null;
  actions_taken?: string | null;
  reported_invima_at?: string | null;
  invima_reference?: string | null;
  reported_secretaria_at?: string | null;
  secretaria_reference?: string | null;
}

export const vigilanceService = {
  list: (params: { date_from?: string; date_to?: string; status?: VigilanceStatus } = {}) =>
    api.get<VigilanceListResponse>('/vigilance/', { params }),

  get: (id: number) => api.get<VigilanceEvent>(`/vigilance/${id}`),

  create: (data: VigilanceEventCreate) => api.post<VigilanceEvent>('/vigilance/', data),

  update: (id: number, data: VigilanceEventUpdate) => api.put<VigilanceEvent>(`/vigilance/${id}`, data),

  report: (dateFrom: string, dateTo: string) =>
    api.get('/vigilance/report', { params: { date_from: dateFrom, date_to: dateTo }, responseType: 'blob' }),
};
