import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronUp, ClipboardCopy, Eye, EyeOff, KeyRound, Pencil, Plus, Shield } from 'lucide-react';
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

const ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  admin: ['Dashboard', 'Productos', 'Inventario', 'Costeo', 'Contratos', 'Proveedores', 'Pedidos', 'Producción', 'Enterprise', 'Reportes', 'Auditoría', 'Mapa', 'Usuarios', 'Configuración'],
  coordinador: ['Dashboard', 'Productos', 'Inventario', 'Costeo', 'Contratos', 'Proveedores', 'Pedidos (aprobar)', 'Producción', 'Enterprise', 'Reportes', 'Mapa', 'Configuración'],
  auxiliar: ['Productos (ver)', 'Inventario', 'Traslados', 'Recepción', 'Exámenes', 'Temperaturas', 'Solicitudes (entregar)', 'Mapa (bodega)'],
  compras: ['Proveedores', 'Pedidos (crear)', 'Reportes de abastecimiento'],
  gerencia: ['Dashboard', 'Reportes gerenciales', 'Rentabilidad', 'Mapa (agregado)'],
  auditor: ['Auditoría', 'Reportes', 'Mapa (agregado)'],
  bacteriologo: ['Kardex personal', 'Solicitudes a bodega', 'Avisos'],
  estadistica: ['Enterprise (importar)', 'Producción', 'Estadística de pedido', 'Pedidos (borrador)', 'Proveedores (ver)'],
  visor_bodega: ['Kardex de bodega (ver)', 'Temperaturas (ver)'],
};

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const [visible, setVisible] = useState(false);
  const isPassword = label.toLowerCase().includes('contraseña');

  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div>
      <p className="mb-1 text-xs font-medium text-slate-500">{label}</p>
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <span className="flex-1 font-mono text-sm text-slate-900 select-all">
          {isPassword && !visible ? '••••••••••' : value}
        </span>
        {isPassword && (
          <button type="button" onClick={() => setVisible(!visible)} className="text-slate-400 hover:text-slate-600" aria-label={visible ? 'Ocultar' : 'Mostrar'}>
            {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
        <button type="button" onClick={copy} className="text-slate-400 hover:text-accent" aria-label="Copiar">
          {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <ClipboardCopy className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

function CredentialsModal({ open, onClose, credentials }: {
  open: boolean;
  onClose: () => void;
  credentials: { name: string; email: string; password: string; role: string } | null;
}) {
  if (!credentials) return null;
  return (
    <Modal open={open} onClose={onClose} title="Usuario creado" footer={
      <button type="button" className="btn-primary" onClick={onClose}>Entendido</button>
    }>
      <div className="space-y-4">
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
          <p className="text-sm font-medium text-emerald-800">
            {credentials.name} fue creado como {credentials.role}.
          </p>
          <p className="mt-1 text-xs text-emerald-700">
            Copia las credenciales y entrégalas al usuario. La contraseña no se puede recuperar después.
          </p>
        </div>
        <CopyField label="Correo" value={credentials.email} />
        <CopyField label="Contraseña" value={credentials.password} />
      </div>
    </Modal>
  );
}

function UserModal({ open, onClose, user, onCreated }: {
  open: boolean;
  onClose: () => void;
  user: AdminUser | null;
  onCreated: (creds: { name: string; email: string; password: string; role: string }) => void;
}) {
  const qc = useQueryClient();
  const { data: sections = [] } = useSections();
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<UserRole>('auxiliar');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [active, setActive] = useState(true);
  const [sectionIds, setSectionIds] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmail(user?.email ?? '');
    setFullName(user?.full_name ?? '');
    setRole(user?.role ?? 'auxiliar');
    setPassword('');
    setShowPassword(false);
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
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['kardex', 'bacteriologists'] });
      if (user) {
        toast.success('Usuario actualizado');
        onClose();
      } else {
        onClose();
        onCreated({ name: fullName.trim(), email: email.trim(), password, role: ROLE_LABELS[role] });
      }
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
          <button type="button" className="btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="submit" form="user-form" className="btn-primary" disabled={save.isPending}>Guardar</button>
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
          {!user && (
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">
                Contraseña inicial <span className="text-danger-600">*</span>
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input w-full pr-10"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label={showPassword ? 'Ocultar' : 'Mostrar'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">Mínimo 8 caracteres</p>
            </div>
          )}
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Activo (puede iniciar sesión)
          </label>
        </div>

        {/* Permisos del rol seleccionado */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <p className="mb-2 text-xs font-semibold text-slate-600">Permisos de {ROLE_LABELS[role]}</p>
          <div className="flex flex-wrap gap-1.5">
            {ROLE_PERMISSIONS[role].map((p) => (
              <span key={p} className="inline-flex items-center rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                {p}
              </span>
            ))}
          </div>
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

function RolePermissionsPanel() {
  const [expanded, setExpanded] = useState(false);
  const roles = Object.keys(ROLE_LABELS) as UserRole[];

  return (
    <div className="card overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center justify-between gap-2 px-5 py-3 text-left hover:bg-slate-50"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Shield className="h-4 w-4 text-accent" aria-hidden />
          Permisos por rol
        </span>
        {expanded ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
      </button>
      {expanded && (
        <div className="divide-y divide-slate-100 border-t border-slate-200">
          {roles.map((r) => (
            <div key={r} className="px-5 py-3">
              <p className="text-sm font-medium text-slate-900">{ROLE_LABELS[r]}</p>
              <p className="mb-1.5 text-xs text-slate-500">{ROLE_HELP[r]}</p>
              <div className="flex flex-wrap gap-1">
                {ROLE_PERMISSIONS[r].map((p) => (
                  <span key={p} className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function UsersPage() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [open, setOpen] = useState(false);
  const [resetting, setResetting] = useState<AdminUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [credentials, setCredentials] = useState<{ name: string; email: string; password: string; role: string } | null>(null);
  const users = useQuery({ queryKey: ['admin-users'], queryFn: async () => (await userAdminService.list()).data });

  const reset = useMutation({
    mutationFn: () => userAdminService.resetPassword(resetting!.id, newPassword),
    onSuccess: () => {
      setResetDone(true);
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const closeReset = () => {
    setResetting(null);
    setResetDone(false);
    setShowResetPw(false);
  };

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
    {
      key: 'role',
      header: 'Rol',
      sortValue: (u) => u.role_label,
      render: (u) => (
        <div>
          <p className="text-sm">{u.role_label}</p>
          <p className="text-xs text-slate-400">{ROLE_HELP[u.role as UserRole]?.slice(0, 50)}</p>
        </div>
      ),
    },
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
            onClick={() => { setEditing(u); setOpen(true); }}
          >
            <Pencil className="h-4 w-4" aria-hidden /> Editar
          </button>
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs"
            onClick={() => { setNewPassword(''); setShowResetPw(false); setResetDone(false); setResetting(u); }}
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
          <button type="button" className="btn-primary" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden /> Nuevo usuario
          </button>
        }
      />

      <RolePermissionsPanel />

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

      <UserModal open={open} onClose={() => setOpen(false)} user={editing} onCreated={setCredentials} />
      <CredentialsModal open={!!credentials} onClose={() => setCredentials(null)} credentials={credentials} />

      {/* Modal de restablecer contraseña */}
      <Modal
        open={!!resetting}
        onClose={closeReset}
        title={resetDone ? 'Contraseña restablecida' : `Restablecer contraseña de ${resetting?.full_name ?? ''}`}
        busy={reset.isPending}
        footer={
          resetDone ? (
            <button type="button" className="btn-primary" onClick={closeReset}>Entendido</button>
          ) : (
            <>
              <button type="button" className="btn-secondary" onClick={closeReset}>Cancelar</button>
              <button type="button" className="btn-primary" disabled={newPassword.length < 8 || reset.isPending} onClick={() => reset.mutate()}>
                Restablecer
              </button>
            </>
          )
        }
      >
        {resetDone ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
              <p className="text-sm font-medium text-emerald-800">
                La contraseña de {resetting?.full_name} fue restablecida.
              </p>
              <p className="mt-1 text-xs text-emerald-700">
                Copia la nueva contraseña y entrégala al usuario. Pídele que la cambie en su primer ingreso.
              </p>
            </div>
            <CopyField label="Correo" value={resetting?.email ?? ''} />
            <CopyField label="Nueva contraseña" value={newPassword} />
          </div>
        ) : (
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">
              Nueva contraseña <span className="text-danger-600">*</span>
            </label>
            <div className="relative">
              <input
                type={showResetPw ? 'text' : 'password'}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="input w-full pr-10"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowResetPw(!showResetPw)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label={showResetPw ? 'Ocultar' : 'Mostrar'}
              >
                {showResetPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">Mínimo 8 caracteres</p>
          </div>
        )}
      </Modal>
    </div>
  );
}
