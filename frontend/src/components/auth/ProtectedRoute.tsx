import { Loader2 } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';

import { useAuth } from '@/hooks/useAuth';

/** Redirige al login si no hay sesión; espera mientras se valida un token guardado. */
export default function ProtectedRoute() {
  const { isAuthenticated, isVerifying } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (isVerifying) {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-primary-500" aria-hidden />
        Verificando sesión…
      </div>
    );
  }
  return <Outlet />;
}
