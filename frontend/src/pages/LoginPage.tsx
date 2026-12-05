import { useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, FlaskConical, Loader2 } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';

import FormField from '@/components/ui/FormField';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (!EMAIL_RE.test(email.trim())) found.email = 'Escribe un correo completo, por ejemplo nombre@rehabilitar.com';
    if (!password) found.password = 'Escribe tu contraseña';
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;

    setSubmitting(true);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (error) {
      setFormError(getErrorMessage(error, 'No se pudo iniciar sesión'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas">
      {/* Panel de marca: solo en pantallas anchas */}
      <aside className="hidden w-[26rem] shrink-0 flex-col justify-between bg-brand px-10 py-10 text-white lg:flex">
        <div className="flex items-center gap-3">
          <span className="inline-flex rounded-xl bg-white/10 p-2.5">
            <FlaskConical className="h-6 w-6" aria-hidden />
          </span>
          <span className="text-lg font-semibold">RehabLab</span>
        </div>
        <div>
          <p className="text-2xl font-semibold leading-snug text-balance">
            Cuánto cuesta cada examen, qué se está por vencer y qué hay que pedir.
          </p>
          <p className="mt-3 text-sm text-white/70">
            Costeo, rentabilidad por contrato y reportes gerenciales. Complementa a SKYLAB.
          </p>
        </div>
        <p className="text-xs text-white/60">Rehabilitar Laboratorio Clínico S.A.S. · Popayán</p>
      </aside>

      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <span className="inline-flex rounded-xl bg-brand p-2.5 text-white">
              <FlaskConical className="h-6 w-6" aria-hidden />
            </span>
            <p className="mt-3 text-sm text-muted">Rehabilitar Laboratorio Clínico S.A.S.</p>
          </div>
          <h1 className="text-2xl font-semibold text-ink">Ingresar a RehabLab</h1>
          <p className="mt-1 text-sm text-muted">Usa el correo y la contraseña que te dio la coordinación.</p>

          <form onSubmit={handleSubmit} noValidate className="card mt-6 space-y-4 p-6">
            {formError && (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger-500/30 bg-danger-50 px-3 py-2 text-sm text-danger-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>
                  {formError}
                  <span className="mt-0.5 block text-xs text-danger-700/80">
                    Revisa el correo y la contraseña. Si la olvidaste, pide al administrador que la restablezca.
                  </span>
                </span>
              </div>
            )}
            <FormField
              label="Correo electrónico"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(v) => {
                setEmail(v);
                setErrors((e) => ({ ...e, email: undefined }));
              }}
              error={errors.email}
            />
            <FormField
              label="Contraseña"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(v) => {
                setPassword(v);
                setErrors((e) => ({ ...e, password: undefined }));
              }}
              error={errors.password}
            />
            <button type="submit" className="btn-primary w-full py-2.5" disabled={submitting}>
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {submitting ? 'Ingresando…' : 'Ingresar'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
