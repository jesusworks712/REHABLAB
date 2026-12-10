import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

import Modal from './Modal';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  /** Qué va a pasar, con los nombres reales */
  message: ReactNode;
  /** Texto del botón: el verbo de la acción ("Quitar del catálogo"), nunca "Aceptar" */
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Confirmación con el estilo del sistema (reemplaza el cuadro gris de window.confirm). */
export default function ConfirmModal({ open, title, message, confirmLabel, danger = false, busy = false, onConfirm, onClose }: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      busy={busy}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="button" className={danger ? 'btn-danger' : 'btn-primary'} onClick={onConfirm} disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-sm text-slate-600">{message}</div>
    </Modal>
  );
}
