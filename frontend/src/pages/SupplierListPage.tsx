import { useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, Building2, Loader2, MoreVertical, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import ConfirmModal from '@/components/ui/ConfirmModal';
import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useSaveSupplier, useSupplierList } from '@/hooks/usePurchasing';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import { permissions } from '@/lib/permissions';
import { RatingBadge } from '@/lib/purchasing';
import { supplierService } from '@/services/api';
import type { SupplierListItem } from '@/types';

// ---------------------------------------------------------------------------
// Modal de creación de proveedor
// ---------------------------------------------------------------------------

type Field =
  | 'code' | 'business_name' | 'trade_name' | 'nit'
  | 'contact_name' | 'phone' | 'email'
  | 'address' | 'city' | 'department'
  | 'payment_terms_days' | 'notes';

type FieldErrors = Partial<Record<Field, string>>;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const EMPTY: Record<Field, string> = {
  code: '', business_name: '', trade_name: '', nit: '',
  contact_name: '', phone: '', email: '',
  address: '', city: '', department: '',
  payment_terms_days: '30', notes: '',
};

function NewSupplierModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const save = useSaveSupplier(undefined);
  const [values, setValues] = useState<Record<Field, string>>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});

  const set = (field: Field) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const err: FieldErrors = {};
    if (!values.code.trim()) err.code = 'Escribe un código (ej.: PROV-008)';
    if (values.business_name.trim().length < 2) err.business_name = 'Escribe el nombre de la empresa';
    if (values.nit && !/^[0-9.\- ]+$/.test(values.nit)) err.nit = 'Solo números, puntos y guion (ej.: 900123456-7)';
    if (values.email && !EMAIL_RE.test(values.email.trim())) err.email = 'Correo no válido';
    const days = Number(values.payment_terms_days);
    if (!Number.isInteger(days) || days < 0 || days > 365) err.payment_terms_days = 'Entre 0 y 365 días';
    setErrors(err);
    if (Object.keys(err).length > 0) return;

    try {
      const saved = await save.mutateAsync({
        code: values.code.trim().toUpperCase(),
        business_name: values.business_name.trim(),
        trade_name: emptyToNull(values.trade_name),
        nit: emptyToNull(values.nit),
        contact_name: emptyToNull(values.contact_name),
        phone: emptyToNull(values.phone),
        email: emptyToNull(values.email),
        address: emptyToNull(values.address),
        city: emptyToNull(values.city),
        department: emptyToNull(values.department),
        payment_terms_days: days,
        notes: emptyToNull(values.notes),
        is_active: true,
      });
      toast.success(`Proveedor "${saved.business_name}" creado`);
      onCreated(saved.id);
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo crear el proveedor'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl">
        {/* Cabecera */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 rounded-t-2xl bg-white px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-accent/10">
              <Building2 className="h-5 w-5 text-accent" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-ink">Nuevo proveedor</h2>
              <p className="text-xs text-muted">Los campos con * son obligatorios</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-slate-100 transition-colors" aria-label="Cerrar">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="p-6 space-y-6">
          {/* Empresa */}
          <div>
            <h3 className="text-sm font-semibold text-slate-700 mb-3 pb-1 border-b border-slate-100">Datos de la empresa</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="Código" required
                value={values.code} onChange={set('code')}
                error={errors.code} placeholder="PROV-008"
                hint="Único · se guarda en mayúsculas"
              />
              <FormField
                label="NIT"
                value={values.nit} onChange={set('nit')}
                error={errors.nit} placeholder="900123456-7"
              />
              <FormField
                label="Razón social" required
                className="sm:col-span-2"
                value={values.business_name} onChange={set('business_name')}
                error={errors.business_name}
                placeholder="Nombre legal de la empresa"
              />
              <FormField
                label="Nombre comercial"
                value={values.trade_name} onChange={set('trade_name')}
                placeholder="Marca o nombre con que se conoce"
              />
              <FormField
                label="Plazo de pago (días)"
                type="number" inputMode="numeric" min={0} max={365}
                value={values.payment_terms_days} onChange={set('payment_terms_days')}
                error={errors.payment_terms_days}
              />
            </div>
          </div>

          {/* Contacto */}
          <div>
            <h3 className="text-sm font-semibold text-slate-700 mb-3 pb-1 border-b border-slate-100">Contacto</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="Nombre de contacto"
                value={values.contact_name} onChange={set('contact_name')}
                placeholder="Ej.: Stiven Dorado"
              />
              <FormField
                label="Teléfono" type="tel"
                value={values.phone} onChange={set('phone')}
                placeholder="310 000 0000"
              />
              <FormField
                label="Correo electrónico" type="email"
                className="sm:col-span-2"
                value={values.email} onChange={set('email')}
                error={errors.email}
                placeholder="contacto@empresa.com"
                hint="A este correo se envía la orden de compra"
              />
            </div>
          </div>

          {/* Ubicación */}
          <div>
            <h3 className="text-sm font-semibold text-slate-700 mb-3 pb-1 border-b border-slate-100">Ubicación</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="Dirección"
                className="sm:col-span-2"
                value={values.address} onChange={set('address')}
                placeholder="Calle, carrera, número…"
              />
              <FormField label="Ciudad" value={values.city} onChange={set('city')} placeholder="Popayán" />
              <FormField label="Departamento" value={values.department} onChange={set('department')} placeholder="Cauca" />
            </div>
          </div>

          {/* Notas */}
          <FormField
            label="Notas"
            multiline
            value={values.notes} onChange={set('notes')}
            placeholder="Observaciones sobre este proveedor…"
          />

          {/* Acciones */}
          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="btn-primary flex items-center gap-2 min-w-[140px] justify-center" disabled={save.isPending}>
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              {save.isPending ? 'Creando…' : 'Crear proveedor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Página principal
// ---------------------------------------------------------------------------

export default function SupplierListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [showModal, setShowModal] = useState(false);
  const [toDelete, setToDelete] = useState<SupplierListItem | null>(null);
  const search = params.get('q') ?? '';
  const activeParam = params.get('estado') ?? 'activos';
  const page = Number(params.get('pagina') ?? '1') || 1;

  const canEdit = permissions.editSuppliers(user?.role);

  const deactivate = useMutation({
    mutationFn: (id: number) => supplierService.deactivate(id),
    onSuccess: () => {
      toast.success('Proveedor desactivado');
      setToDelete(null);
      qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('pagina' in changes)) next.delete('pagina');
    setParams(next, { replace: true });
  };

  const active = activeParam === 'activos' ? true : activeParam === 'inactivos' ? false : '';
  const suppliers = useSupplierList({ search: search || undefined, active, page });

  const columns: Column<SupplierListItem>[] = [
    {
      key: 'code',
      header: 'Código',
      sortValue: (s) => s.code,
      render: (s) => <span className="font-mono text-xs">{s.code}</span>,
    },
    {
      key: 'company',
      header: 'Empresa',
      sortValue: (s) => s.business_name,
      render: (s) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{s.business_name}</p>
          <p className="text-xs text-slate-500">
            {[s.nit && `NIT ${s.nit}`, s.city].filter(Boolean).join(' · ')}
          </p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contacto',
      sortValue: (s) => s.contact_name,
      render: (s) => s.contact_name ?? <span className="text-slate-400">—</span>,
    },
    {
      key: 'phone',
      header: 'Teléfono',
      hideOnMobile: true,
      render: (s) => s.phone ?? <span className="text-slate-400">—</span>,
    },
    {
      key: 'email',
      header: 'Correo',
      hideOnMobile: true,
      render: (s) =>
        s.email ? (
          <a href={`mailto:${s.email}`} onClick={(e) => e.stopPropagation()} className="text-primary-700 hover:underline">
            {s.email}
          </a>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: 'products',
      header: 'Productos',
      align: 'center',
      sortValue: (s) => s.products_count,
      render: (s) => <span className="tabular-nums">{s.products_count}</span>,
    },
    {
      key: 'rating',
      header: 'Calificación',
      sortValue: (s) => s.rating.score,
      render: (s) => (
        <div className="flex flex-col items-start gap-1">
          <RatingBadge rating={s.rating} />
          {s.open_incidents > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-warning-700">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              {s.open_incidents} {s.open_incidents === 1 ? 'incidente abierto' : 'incidentes abiertos'}
            </span>
          )}
        </div>
      ),
    },
    ...(canEdit ? [{
      key: 'actions' as const,
      header: '',
      align: 'right' as const,
      render: (s: SupplierListItem) => (
        <div className="relative flex justify-end" onClick={(e) => e.stopPropagation()}>
          <details className="group">
            <summary className="btn-ghost cursor-pointer list-none rounded p-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
              aria-label={`Acciones para ${s.business_name}`}>
              <MoreVertical className="h-4 w-4 text-slate-500" aria-hidden />
            </summary>
            <div className="absolute right-0 z-10 mt-1 w-40 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                onClick={() => navigate(`/suppliers/${s.id}`)}
              >
                <Pencil className="h-4 w-4" aria-hidden /> Editar
              </button>
              {s.is_active && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm text-danger-700 hover:bg-danger-50"
                  onClick={() => setToDelete(s)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden /> Desactivar
                </button>
              )}
            </div>
          </details>
        </div>
      ),
    }] : []),
  ];

  return (
    <>
      <PageHeader
        title="Proveedores"
        description="Con quién se compra cada insumo, a qué precio y cómo ha cumplido"
        actions={
          canEdit && (
            <button onClick={() => setShowModal(true)} className="btn-primary flex items-center gap-2">
              <Plus className="h-4 w-4" aria-hidden /> Nuevo proveedor
            </button>
          )
        }
      />

      <DataTable
        data={suppliers.data?.data}
        columns={columns}
        rowKey={(s) => s.id}
        loading={suppliers.isFetching}
        onRowClick={(s) => navigate(`/suppliers/${s.id}`)}
        rowClassName={(s) => (s.is_active ? undefined : 'opacity-60')}
        emptyMessage={search ? 'Ningún proveedor coincide con la búsqueda' : 'Aún no hay proveedores registrados'}
        pagination={{
          page,
          pages: suppliers.data?.pages ?? 1,
          total: suppliers.data?.total ?? 0,
          onPageChange: (p) => update({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <>
            <div className="sm:w-80">
              <SearchInput
                value={search}
                onChange={(v) => update({ q: v || null })}
                placeholder="Empresa, contacto, código o NIT…"
                label="Buscar proveedores"
              />
            </div>
            <SelectField
              aria-label="Filtrar por estado"
              className="sm:w-44"
              value={activeParam}
              onChange={(v) => update({ estado: v === 'activos' ? null : v })}
              options={[
                { value: 'activos', label: 'Activos' },
                { value: 'inactivos', label: 'Inactivos' },
                { value: 'todos', label: 'Todos' },
              ]}
            />
          </>
        }
      />

      {showModal && (
        <NewSupplierModal
          onClose={() => setShowModal(false)}
          onCreated={(id) => {
            setShowModal(false);
            suppliers.refetch();
            navigate(`/suppliers/${id}`);
          }}
        />
      )}

      <ConfirmModal
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={() => toDelete && deactivate.mutate(toDelete.id)}
        title={`¿Desactivar "${toDelete?.business_name}"?`}
        message="El proveedor quedará inactivo y no aparecerá en los listados por defecto. No se elimina el historial de pedidos ni incidentes."
        confirmLabel="Sí, desactivar"
        busy={deactivate.isPending}
      />
    </>
  );
}
