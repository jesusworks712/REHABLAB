import { useEffect } from 'react';
import type { ReactNode } from 'react';
import toast from 'react-hot-toast';
import { Navigate } from 'react-router-dom';

import { useAuth } from '@/hooks/useAuth';
import { homePath } from '@/lib/permissions';
import type { UserRole } from '@/types';

interface RequireRoleProps {
  allowed: (role: UserRole | undefined) => boolean;
  children: ReactNode;
}

/** Si el rol no puede ver la página, vuelve a su página de inicio con un aviso. */
export default function RequireRole({ allowed, children }: RequireRoleProps) {
  const { user } = useAuth();
  const ok = allowed(user?.role);

  useEffect(() => {
    if (user && !ok) toast.error('Tu rol no tiene acceso a esa página', { id: 'sin-permiso' });
  }, [user, ok]);

  if (!user) return null;
  return ok ? <>{children}</> : <Navigate to={homePath(user.role)} replace />;
}
