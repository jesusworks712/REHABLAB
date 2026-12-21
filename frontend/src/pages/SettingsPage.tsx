import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Pencil, Plus } from 'lucide-react';
import toast from 'react-hot-toast';

import { ActiveBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useUnits, useWarehouses } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, numberToText, parseDecimal } from '@/lib/forms';
import { permissions } from '@/lib/permissions';
import { settingsService, userAdminService } from '@/services/labApi';
import type { MeasurementUnit, Parameter, SectionConfig, Warehouse } from '@/types';

type Tab = 'parameters' | 'sections' | 'warehouses' | 'units';

const TABS: { value: Tab; label: string }[] = [
  { value: 'parameters', label: 'Parámetros' },
  { value: 'sections', label: 'Secciones' },
  { value: 'warehouses', label: 'Bodegas' },
  { value: 'units', label: 'Unidades' },
];

function useInvalidateCatalogs() {
  const qc = useQueryClient();
  return () => {
    for (const key of [['settings'], ['catalogs'], ['sections'], ['products']]) qc.invalidateQueries({ queryKey: key });
  };
}

function SaveFooter({ onCancel, disabled, form }: { onCancel: () => void; disabled: boolean; form: string }) {
  return (
    <>
      <button type="button" className="btn-secondary" onClick={onCancel}>
        Cancelar
      </button>
      <button type="submit" form={form} className="btn-primary" disabled={disabled}>
        Guardar
      </button>
    </>
  );
}

// ---------------------------------------------------------------- Parámetros
function ParametersTab() {
  const qc = useQueryClient();
  const params = useQuery({ queryKey: ['settings', 'parameters'], queryFn: async () => (await settingsService.parameters()).data });
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (params.data) setValues(Object.fromEntries(params.data.map((p) => [p.key, p.value])));
  }, [params.data]);

  const save = useMutation({
    mutationFn: (p: Parameter) => settingsService.saveParameter(p.key, values[p.key] ?? ''),
    onSuccess: (_d, p) => {
      toast.success(`${p.label}: guardado`);
      qc.invalidateQueries({ queryKey: ['settings', 'parameters'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (params.isLoading) return <p className="text-sm text-slate-500">Cargando…</p>;
  return (
    <div className="divide-y divide-slate-100">
      {(params.data ?? []).map((p) => {
        const changed = (values[p.key] ?? '') !== p.value;
        return (
          <form
            key={p.key}
            className="flex flex-wrap items-end gap-3 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(p);
            }}
          >
            {p.type === 'user' ? (
              <SelectField
                className="min-w-[16rem] flex-1"
                label={p.label}
                value={values[p.key] ?? ''}
                onChange={(v) => setValues((prev) => ({ ...prev, [p.key]: v }))}
                placeholder="Sin asignar"
                options={p.options ?? []}
              />
            ) : (
              <FormField
                className="min-w-[16rem] flex-1"
                label={p.label}
                inputMode={p.type === 'int' ? 'numeric' : undefined}
                value={values[p.key] ?? ''}
                onChange={(v) => setValues((prev) => ({ ...prev, [p.key]: v }))}
              />
            )}
            <button type="submit" className="btn-secondary" disabled={!changed || save.isPending}>
              Guardar
            </button>
          </form>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- Secciones
function SectionsTab() {
  const { user } = useAuth();
  const isAdmin = permissions.manageUsers(user?.role);
  const invalidate = useInvalidateCatalogs();
  const sections = useQuery({ queryKey: ['settings', 'sections'], queryFn: async () => (await settingsService.sections()).data });
  const users = useQuery({ queryKey: ['admin-users'], queryFn: async () => (await userAdminService.list()).data, enabled: isAdmin });
  const [editing, setEditing] = useState<SectionConfig | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [responsible, setResponsible] = useState('');
  const [active, setActive] = useState(true);
  const [processed, setProcessed] = useState(true);
  const [inventoryMode, setInventoryMode] = useState<'examenes' | 'solicitudes'>('examenes');
  const [tracksEnv, setTracksEnv] = useState(false);
  const [tMin, setTMin] = useState('');
  const [tMax, setTMax] = useState('');
  const [hMin, setHMin] = useState('');
  const [hMax, setHMax] = useState('');
  const [error, setError] = useState<string | null>(null);

  const edit = (s: SectionConfig | null) => {
    setEditing(s);
    setName(s?.name ?? '');
    setCode(s?.code ?? '');
    setDescription(s?.description ?? '');
    setResponsible(s?.responsible_user_id ?? '');
    setActive(s?.is_active ?? true);
    setProcessed(s?.processed_in_lab ?? true);
    setInventoryMode(s?.inventory_mode ?? 'examenes');
    setTracksEnv(s?.tracks_environment ?? false);
    setTMin(s?.env_temp_min != null ? String(s.env_temp_min) : '');
    setTMax(s?.env_temp_max != null ? String(s.env_temp_max) : '');
    setHMin(s?.env_humidity_min != null ? String(s.env_humidity_min) : '');
    setHMax(s?.env_humidity_max != null ? String(s.env_humidity_max) : '');
    setError(null);
    setOpen(true);
  };

  const save = useMutation({
    mutationFn: () =>
      settingsService.saveSection(
        {
          name: name.trim(),
          code: emptyToNull(code),
          description: emptyToNull(description),
          responsible_user_id: responsible || null,
          is_active: active,
          processed_in_lab: processed,
          inventory_mode: inventoryMode,
          tracks_environment: tracksEnv,
          env_temp_min: tMin.trim() ? parseFloat(tMin.replace(',', '.')) : null,
          env_temp_max: tMax.trim() ? parseFloat(tMax.replace(',', '.')) : null,
          env_humidity_min: hMin.trim() ? parseFloat(hMin.replace(',', '.')) : null,
          env_humidity_max: hMax.trim() ? parseFloat(hMax.replace(',', '.')) : null,
        },
        editing?.id,
      ),
    onSuccess: () => {
      toast.success('Sección guardada');
      setOpen(false);
      invalidate();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const columns: Column<SectionConfig>[] = [
    { key: 'name', header: 'Sección', sortValue: (s) => s.name, render: (s) => <span className="font-medium text-slate-900">{s.name}</span> },
    { key: 'code', header: 'Código', render: (s) => <span className="font-mono text-xs">{s.code ?? '—'}</span> },
    { key: 'resp', header: 'Responsable', render: (s) => s.responsible ?? '—' },
    { key: 'products', header: 'Productos', align: 'right', render: (s) => <span className="tabular-nums">{s.products}</span> },
    {
      key: 'env',
      header: 'Ambiente',
      render: (s) => s.tracks_environment ? (
        <span className="text-xs text-blue-600">
          {s.env_temp_min != null || s.env_temp_max != null ? `${s.env_temp_min ?? '?'}–${s.env_temp_max ?? '?'} °C` : 'temp.'}
          {(s.env_humidity_min != null || s.env_humidity_max != null) ? ` / ${s.env_humidity_min ?? '?'}–${s.env_humidity_max ?? '?'} %` : ''}
        </span>
      ) : <span className="text-xs text-muted">—</span>,
    },
    {
      key: 'inv_mode',
      header: 'Inventario',
      render: (s) => s.inventory_mode === 'solicitudes'
        ? <span className="inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200">Solicitudes</span>
        : <span className="text-xs text-muted">Exámenes</span>,
    },
    {
      key: 'active',
      header: 'Estado',
      render: (s) => (
        <span className="flex flex-wrap items-center gap-1">
          <ActiveBadge active={s.is_active} />
          {!s.processed_in_lab && <span className="text-xs text-muted">Se remite</span>}
        </span>
      ),
    },
    {
      key: 'edit',
      header: '',
      align: 'right',
      render: (s) => (
        <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => edit(s)}>
          <Pencil className="h-4 w-4" aria-hidden /> Editar
        </button>
      ),
    },
  ];

  return (
    <>
      <DataTable
        data={sections.data}
        columns={columns}
        rowKey={(s) => s.id}
        loading={sections.isLoading}
        toolbar={
          <button type="button" className="btn-primary" onClick={() => edit(null)}>
            <Plus className="h-4 w-4" aria-hidden /> Nueva sección
          </button>
        }
      />
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Editar ${editing.name}` : 'Nueva sección'}
        busy={save.isPending}
        footer={<SaveFooter onCancel={() => setOpen(false)} disabled={save.isPending} form="section-form" />}
      >
        <form
          id="section-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length < 2) return setError('Escribe el nombre');
            save.mutate();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Nombre" required value={name} onChange={setName} />
            <FormField label="Código" value={code} onChange={setCode} placeholder="Ej.: QUI" />
          </div>
          <FormField label="Descripción" multiline rows={2} value={description} onChange={setDescription} />
          {isAdmin ? (
            <SelectField
              label="Responsable"
              value={responsible}
              onChange={setResponsible}
              placeholder="Sin responsable"
              options={(users.data ?? []).filter((u) => u.is_active).map((u) => ({ value: u.id, label: `${u.full_name} (${u.role_label})` }))}
            />
          ) : (
            <p className="text-sm text-slate-500">Responsable: {editing?.responsible ?? 'sin asignar'} (lo asigna el administrador)</p>
          )}
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Activa
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={processed} onChange={(e) => setProcessed(e.target.checked)} />
            <span>
              Se procesa en el laboratorio
              <span className="block text-xs text-slate-500">
                Desmarcar si se remite a otro laboratorio: sus exámenes no cuentan en el pedido ni en la conciliación.
              </span>
            </span>
          </label>
          <fieldset className="rounded-lg border border-slate-200 p-3 space-y-2">
            <legend className="text-xs font-semibold text-slate-600 px-1">Modo de inventario</legend>
            <label className="flex items-start gap-2 cursor-pointer text-sm text-slate-700">
              <input type="radio" name="inventory_mode" value="examenes" checked={inventoryMode === 'examenes'}
                onChange={() => setInventoryMode('examenes')} className="mt-0.5" />
              <span>
                Descuento por exámenes (FEFO)
                <span className="block text-xs text-slate-500">
                  El sistema descuenta el stock al registrar cada examen. Modo estándar.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer text-sm text-slate-700">
              <input type="radio" name="inventory_mode" value="solicitudes" checked={inventoryMode === 'solicitudes'}
                onChange={() => setInventoryMode('solicitudes')} className="mt-0.5" />
              <span>
                Descuento por solicitudes a bodega
                <span className="block text-xs text-slate-500">
                  Jair entrega los reactivos vía solicitudes y ese movimiento descuenta el stock.
                  El registro de exámenes guarda el costo estimado pero no toca el inventario.
                </span>
              </span>
            </label>
          </fieldset>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={tracksEnv} onChange={(e) => setTracksEnv(e.target.checked)} />
            <span>
              Control de temperatura y humedad
              <span className="block text-xs text-slate-500">
                Activa para registrar lecturas diarias de temperatura y humedad de esta sección en la planilla de Temperaturas → Secciones.
              </span>
            </span>
          </label>
          {tracksEnv && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
              <p className="text-xs font-medium text-slate-600">Rango de temperatura (°C)</p>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Mínima" inputMode="decimal" value={tMin} onChange={setTMin} placeholder="18" />
                <FormField label="Máxima" inputMode="decimal" value={tMax} onChange={setTMax} placeholder="28" />
              </div>
              <p className="text-xs font-medium text-slate-600">Rango de humedad (%)</p>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Mínima" inputMode="decimal" value={hMin} onChange={setHMin} placeholder="40" />
                <FormField label="Máxima" inputMode="decimal" value={hMax} onChange={setHMax} placeholder="70" />
              </div>
            </div>
          )}
          {error && <p className="text-sm text-danger-700">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

// ---------------------------------------------------------------- Bodegas
function WarehousesTab() {
  const invalidate = useInvalidateCatalogs();
  const warehouses = useWarehouses();
  const [editing, setEditing] = useState<Warehouse | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [cold, setCold] = useState(false);
  const [tMin, setTMin] = useState('');
  const [tMax, setTMax] = useState('');
  const [error, setError] = useState<string | null>(null);

  const edit = (w: Warehouse | null) => {
    setEditing(w);
    setName(w?.name ?? '');
    setLocation(w?.location ?? '');
    setCold(!!w?.temperature_controlled);
    setTMin(numberToText(w?.temperature_min));
    setTMax(numberToText(w?.temperature_max));
    setError(null);
    setOpen(true);
  };

  const save = useMutation({
    mutationFn: () =>
      settingsService.saveWarehouse(
        {
          name: name.trim(),
          location: emptyToNull(location),
          temperature_controlled: cold,
          temperature_min: cold ? parseDecimal(tMin) : null,
          temperature_max: cold ? parseDecimal(tMax) : null,
          is_active: true,
        },
        editing?.id,
      ),
    onSuccess: () => {
      toast.success('Bodega guardada');
      setOpen(false);
      invalidate();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const columns: Column<Warehouse>[] = [
    { key: 'name', header: 'Bodega', sortValue: (w) => w.name, render: (w) => <span className="font-medium text-slate-900">{w.name}</span> },
    { key: 'loc', header: 'Ubicación', render: (w) => w.location ?? '—' },
    {
      key: 'temp',
      header: 'Temperatura',
      render: (w) => (w.temperature_controlled ? `${w.temperature_min ?? '?'} a ${w.temperature_max ?? '?'} °C` : 'Ambiente'),
    },
    {
      key: 'edit',
      header: '',
      align: 'right',
      render: (w) => (
        <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => edit(w)}>
          <Pencil className="h-4 w-4" aria-hidden /> Editar
        </button>
      ),
    },
  ];

  return (
    <>
      <DataTable
        data={warehouses.data}
        columns={columns}
        rowKey={(w) => w.id}
        loading={warehouses.isLoading}
        toolbar={
          <button type="button" className="btn-primary" onClick={() => edit(null)}>
            <Plus className="h-4 w-4" aria-hidden /> Nueva bodega
          </button>
        }
      />
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Editar ${editing.name}` : 'Nueva bodega'}
        busy={save.isPending}
        footer={<SaveFooter onCancel={() => setOpen(false)} disabled={save.isPending} form="warehouse-form" />}
      >
        <form
          id="warehouse-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length < 2) return setError('Escribe el nombre');
            save.mutate();
          }}
        >
          <FormField label="Nombre" required value={name} onChange={setName} />
          <FormField label="Ubicación" value={location} onChange={setLocation} />
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={cold} onChange={(e) => setCold(e.target.checked)} /> Temperatura controlada
          </label>
          {cold && (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Mínima (°C)" inputMode="decimal" value={tMin} onChange={setTMin} />
              <FormField label="Máxima (°C)" inputMode="decimal" value={tMax} onChange={setTMax} />
            </div>
          )}
          {error && <p className="text-sm text-danger-700">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

// ---------------------------------------------------------------- Unidades
function UnitsTab() {
  const invalidate = useInvalidateCatalogs();
  const units = useUnits();
  const [editing, setEditing] = useState<MeasurementUnit | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [abbr, setAbbr] = useState('');
  const [error, setError] = useState<string | null>(null);

  const edit = (u: MeasurementUnit | null) => {
    setEditing(u);
    setName(u?.name ?? '');
    setAbbr(u?.abbreviation ?? '');
    setError(null);
    setOpen(true);
  };

  const save = useMutation({
    mutationFn: () => settingsService.saveUnit({ name: name.trim(), abbreviation: abbr.trim() }, editing?.id),
    onSuccess: () => {
      toast.success('Unidad guardada');
      setOpen(false);
      invalidate();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const columns: Column<MeasurementUnit>[] = [
    { key: 'name', header: 'Unidad', sortValue: (u) => u.name, render: (u) => u.name },
    { key: 'abbr', header: 'Abreviatura', render: (u) => <span className="font-mono text-xs">{u.abbreviation}</span> },
    {
      key: 'edit',
      header: '',
      align: 'right',
      render: (u) => (
        <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => edit(u)}>
          <Pencil className="h-4 w-4" aria-hidden /> Editar
        </button>
      ),
    },
  ];

  return (
    <>
      <DataTable
        data={units.data}
        columns={columns}
        rowKey={(u) => u.id}
        loading={units.isLoading}
        toolbar={
          <button type="button" className="btn-primary" onClick={() => edit(null)}>
            <Plus className="h-4 w-4" aria-hidden /> Nueva unidad
          </button>
        }
      />
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Editar ${editing.name}` : 'Nueva unidad'}
        size="sm"
        busy={save.isPending}
        footer={<SaveFooter onCancel={() => setOpen(false)} disabled={save.isPending} form="unit-form" />}
      >
        <form
          id="unit-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !abbr.trim()) return setError('Escribe el nombre y la abreviatura');
            save.mutate();
          }}
        >
          <FormField label="Nombre" required value={name} onChange={setName} placeholder="Ej.: Mililitro" />
          <FormField label="Abreviatura" required value={abbr} onChange={setAbbr} placeholder="Ej.: mL" />
          {error && <p className="text-sm text-danger-700">{error}</p>}
        </form>
      </Modal>
    </>
  );
}

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>('parameters');
  return (
    <div className="space-y-6">
      <PageHeader title="Configuración" description="Parámetros del sistema y catálogos básicos. Todos los cambios quedan en la auditoría." />
      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => setTab(t.value)}
            className={clsx('rounded-lg px-4 py-2 text-sm font-medium', tab === t.value ? 'bg-primary-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50')}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="card p-4">
        {tab === 'parameters' && <ParametersTab />}
        {tab === 'sections' && <SectionsTab />}
        {tab === 'warehouses' && <WarehousesTab />}
        {tab === 'units' && <UnitsTab />}
      </div>
    </div>
  );
}
