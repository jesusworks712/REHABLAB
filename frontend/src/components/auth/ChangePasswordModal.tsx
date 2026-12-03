import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import { getErrorMessage } from '@/lib/errors';
import { authService } from '@/services/api';

/** El usuario cambia su propia contraseña (queda en la auditoría). */
export default function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setCurrent('');
      setNext('');
      setConfirm('');
      setErrors({});
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!current) errs.current = 'Escribe tu contraseña actual';
    if (next.length < 8) errs.next = 'Mínimo 8 caracteres';
    else if (next === current) errs.next = 'Debe ser distinta de la actual';
    if (confirm !== next) errs.confirm = 'No coincide con la nueva contraseña';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await authService.changePassword(current, next);
      toast.success('Contraseña actualizada');
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo cambiar la contraseña'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      size="sm"
      title="Cambiar contraseña"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" form="password-form" className="btn-primary" disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Guardar
          </button>
        </>
      }
    >
      <form id="password-form" onSubmit={submit} noValidate className="space-y-4">
        <FormField label="Contraseña actual" type="password" autoComplete="current-password" value={current} onChange={setCurrent} error={errors.current} />
        <FormField label="Nueva contraseña" type="password" autoComplete="new-password" value={next} onChange={setNext} error={errors.next} hint="Mínimo 8 caracteres" />
        <FormField label="Confirmar nueva contraseña" type="password" autoComplete="new-password" value={confirm} onChange={setConfirm} error={errors.confirm} />
      </form>
    </Modal>
  );
}
