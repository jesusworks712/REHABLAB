export type TicketType = 'error' | 'mejora' | 'pregunta';
export type TicketStatus = 'borrador' | 'enviado' | 'en_revision' | 'resuelto' | 'archivado';
export type TicketPriority = 'normal' | 'media' | 'alta' | 'urgente';

export interface SupportAttachment {
  id: number;
  original_name: string;
  mime_type: string;
  file_size: number;
  message_id: number | null;
  purged_at: string | null;
  created_at: string;
}

export interface SupportMessage {
  id: number;
  sender_id: string;
  sender_name: string;
  is_admin: boolean;
  content: string;
  attachments: SupportAttachment[];
  created_at: string;
}

export interface TicketSummary {
  id: number;
  ticket_number: string;
  title: string;
  ticket_type: TicketType;
  status: TicketStatus;
  priority: TicketPriority;
  created_by_name: string;
  created_by_role: string;
  submitted_at: string | null;
  resolved_at: string | null;
  has_response: boolean;
  attachment_count: number;
  created_at: string;
  updated_at: string;
}

export interface TicketDetail extends TicketSummary {
  description: string | null;
  admin_response: string | null;
  responded_by_name: string | null;
  responded_at: string | null;
  archived_at: string | null;
  attachments: SupportAttachment[];
  messages: SupportMessage[];
}
