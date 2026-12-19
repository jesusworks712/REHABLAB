import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Pencil, Plus } from 'lucide-react';
import toast from 'react-hot-toast';

import { ActiveBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useSections } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/permissions';
import { userAdminService } from '@/services/labApi';
import type { AdminUser, UserRole } from '@/types';

const ROLE_HELP: Record<UserRole, string> = {
  admin: 'Todo el sistema, incluidos usuarios y reapertura de períodos.',
  coordinador: 'Inventario, costeo, contratos, producción, cierres y aprobación de pedidos.',
  auxiliar: 'Movimientos de inventario, traslados, recepción de pedidos y registro de exámenes.',
  compras: 'Proveedores, pedidos y reportes de abastecimiento.',
  gerencia: 'Dashboard y reportes gerenciales (solo lectura).',
  auditor: 'Auditoría completa y reportes de trazabilidad (solo lectura).',
  bacteriologo: 'Solo su Kardex personal, en las secciones asignadas.',
  estadistica: 'Sube los informes de Enterprise, calcula la estadística y arma pedidos en borrador (no los aprueba).',
  visor_bodega: 'Solo puede ver el Kardex de bodega y las temperaturas (sin escribir).',
};

function UserModal({ open, onClose, user }: { open: boolean; onClose: () => void; user: AdminUser | null }) {
  const qc = useQueryClient();
  const { data: sections = [] } = useSections();
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<UserRole>('auxiliar');
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(true);
  const [sectionIds, setSectionIds] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmail(user?.email ?? '');
    setFullName(user?.full_name ?? '');
    setRole(user?.role ?? 'auxiliar');
    setPassword('');
    setActive(user?.is_active ?? true);
    setSectionIds(user?.sections.map((s) => s.id) ?? []);
    setError(null);
  }, [open, user]);

  const save = useMutation({
    mutationFn: () =>
      user
        ? userAdminService.update(user.id, { full_name: fullName.trim(), role, is_active: active, section_ids: sectionIds })
        : userAdminService.create({ email: email.trim(), full_name: fullName.trim(), role, password, is_active: active, section_ids: sectionIds }),
    onSuccess: () => {
      toast.success(user ? 'Usuario actualizado' : 'Usuario creado');
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['kardex', 'bacteriologists'] });
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!user && !/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Escribe un correo válido');
    if (fullName.trim().length < 3) return setError('Escribe el nombre completo');
    if (!user && password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres');
    if (role === 'bacteriologo' && !sectionIds.length) return setError('Asigna al menos una sección al bacteriólogo');
    setError(null);
    save.mutate();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={user ? `Editar ${user.full_name}` : 'Nuevo usuario'}
      size="lg"
      busy={save.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="user-form" className="btn-primary" disabled={save.isPending}>
            Guardar
          </button>
        </>
      }
    >
      <form id="user-form" onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Correo" type="email" required value={email} onChange={setEmail} disabled={!!user} autoComplete="off" />
          <FormField label="Nombre completo" required value={fullName} onChange={setFullName} />
          <SelectField
            label="Rol"
            required
            value={role}
            onChange={(v) => setRole(v as UserRole)}
            options={(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
            hint={ROLE_HELP[role]}
          />
          {!user && <FormField label="Contraseña inicial" type="password" required value={password} onChange={setPassword} hint="Mínimo 8 caracteres" autoComplete="new-password" />}
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Activo (puede iniciar sesión)
          </label>
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-slate-700">
            Secciones {role === 'bacteriologo' ? '(obligatorio: define qué productos ve en su Kardex)' : '(opcional)'}
          </legend>
          <div className="grid gap-1 rounded-lg border border-slate-200 p-2 sm:grid-cols-2">
            {sections.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={sectionIds.includes(s.id)}
                  onChange={() => setSectionIds((prev) => (prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id]))}
                />
                {s.name}
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p className="text-sm text-danger-700">{error}</p>}
      </form>
    </Modal>
  );
}

export default function UsersPage() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [open, setOpen] = useState(false);
  const [resetting, setResetting] = useState<AdminUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const users = useQuery({ queryKey: ['admin-users'], queryFn: async () => (await userAdminService.list()).data });

  const reset = useMutation({
    mutationFn: () => userAdminService.resetPassword(resetting!.id, newPassword),
    onSuccess: () => {
      toast.success('Contraseña restablecida. Entrégala al usuario y pídele que la cambie.');
      setResetting(null);
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const columns: Column<AdminUser>[] = [
    {
      key: 'name',
      header: 'Usuario',
      sortValue: (u) => u.full_name,
      render: (u) => (
        <div>
          <p className="font-medium text-slate-900">
            {u.full_name} {u.id === me?.id && <span className="text-xs text-slate-500">(tú)</span>}
          </p>
          <p className="text-xs text-slate-500">{u.email}</p>
        </div>
      ),
    },
    { key: 'role', header: 'Rol', sortValue: (u) => u.role_label, render: (u) => u.role_label },
    { key: 'sections', header: 'Secciones', hideOnMobile: true, render: (u) => <span className="text-xs">{u.sections.map((s) => s.name).join(', ') || '—'}</span> },
    { key: 'last', header: 'Último ingreso', hideOnMobile: true, sortValue: (u) => u.last_login ?? '', render: (u) => <span className="text-xs">{u.last_login ? formatDateTime(u.last_login) : 'Nunca'}</span> },
    { key: 'active', header: 'Estado', render: (u) => <ActiveBadge active={u.is_active} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (u) => (
        <div className="flex justify-end gap-1">
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs"
            onClick={() => {
              setEditing(u);
              setOpen(true);
            }}
          >
            <Pencil className="h-4 w-4" aria-hidden /> Editar
          </button>
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs"
            onClick={() => {
              setNewPassword('');
              setResetting(u);
            }}
          >
            <KeyRound className="h-4 w-4" aria-hidden /> Contraseña
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usuarios"
        description="Cuentas del sistema y sus roles. Los usuarios no se borran: se desactivan para conservar la auditoría."
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden /> Nuevo usuario
          </button>
        }
      />
      <div>
        <DataTable
          data={users.data}
          columns={columns}
          rowKey={(u) => u.id}
          loading={users.isLoading}
          searchText={(u) => `${u.full_name} ${u.email} ${u.role_label}`}
          rowClassName={(u) => (u.is_active ? undefined : 'opacity-60')}
        />
      </div>
      <UserModal open={open} onClose={() => setOpen(false)} user={editing} />
      <Modal
        open={!!resetting}
        onClose={() => setResetting(null)}
        title={`Restablecer contraseña de ${resetting?.full_name ?? ''}`}
        busy={reset.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setResetting(null)}>
              Cancelar
            </button>
            <button type="button" className="btn-primary" disabled={newPassword.length < 8 || reset.isPending} onClick={() => reset.mutate()}>
              Restablecer
            </button>
          </>
        }
      >
        <FormField label="Nueva contraseña" type="password" required value={newPassword} onChange={setNewPassword} hint="Mínimo 8 caracteres" autoComplete="new-password" />
      </Modal>
    </div>
  );
}
