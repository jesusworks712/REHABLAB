/** Cliente del módulo de soporte y mejoras (migración 023). */
import api from './api';
import type { TicketDetail, TicketSummary } from '@/types/support';

export const supportService = {
  list: () => api.get<TicketSummary[]>('/support/tickets'),
  get: (id: number) => api.get<TicketDetail>(`/support/tickets/${id}`),
  count: () => api.get<{ count: number }>('/support/tickets/count'),

  create: (data: { title: string; description?: string; ticket_type: string; priority?: string }) =>
    api.post<TicketDetail>('/support/tickets', data),

  update: (id: number, data: { title?: string; description?: string; ticket_type?: string; priority?: string }) =>
    api.put<TicketDetail>(`/support/tickets/${id}`, data),

  submit: (id: number) => api.post<TicketDetail>(`/support/tickets/${id}/submit`),

  sendMessage: (ticketId: number, content: string, files: File[] = []) => {
    const form = new FormData();
    form.append('content', content);
    files.forEach((f) => form.append('files', f));
    return api.post<import('@/types/support').TicketDetail>(`/support/tickets/${ticketId}/messages`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  delete: (id: number) => api.delete(`/support/tickets/${id}`),

  uploadAttachment: (id: number, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post(`/support/tickets/${id}/attachments`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },

  deleteAttachment: (ticketId: number, attId: number) =>
    api.delete(`/support/tickets/${ticketId}/attachments/${attId}`),

  /** Descarga el adjunto con autenticación y abre/descarga en el navegador. */
  downloadAttachment: async (ticketId: number, attId: number, filename: string, inline = false) => {
    const res = await api.get(`/support/tickets/${ticketId}/attachments/${attId}`, {
      responseType: 'blob',
    });
    const blob = new Blob([res.data as BlobPart], { type: (res.headers['content-type'] as string) || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    if (!inline) a.download = filename;
    else a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },

  // Admin
  markInReview: (id: number) => api.post<TicketDetail>(`/support/tickets/${id}/review`),
  respond: (id: number, admin_response: string | null) =>
    api.post<TicketDetail>(`/support/tickets/${id}/respond`, { admin_response }),
  purge: (dias = 90) => api.post(`/support/purge`, null, { params: { dias } }),
};

