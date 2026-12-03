import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import toast from 'react-hot-toast';

import { ActiveBadge } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useSections } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import { procedureService } from '@/services/api';
import { equipmentService } from '@/services/labApi';
import type { Equipment } from '@/types';

function EquipmentModal({ open, onClose, equipment }: { open: boolean; onClose: () => void; equipment: Equipment | null }) {
  const qc = useQueryClient();
  const { data: sections = [] } = useSections();
  const [sectionId, setSectionId] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [serial, setSerial] = useState('');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);
  const [procIds, setProcIds] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSectionId(equipment ? String(equipment.section_id) : '');
    setName(equipment?.name ?? '');
    setBrand(equipment?.brand ?? '');
    setModel(equipment?.model ?? '');
    setSerial(equipment?.serial_number ?? '');
    setNotes(equipment?.notes ?? '');
    setActive(equipment?.is_active ?? true);
    setProcIds(equipment?.procedures.map((p) => p.id) ?? []);
    setError(null);
  }, [open, equipment]);

  const procedures = useQuery({
    queryKey: ['procedures', 'by-section', sectionId],
    queryFn: async () => (await procedureService.list({ section_id: Number(sectionId), per_page: 200 })).data.data,
    enabled: open && !!sectionId,
  });

  const save = useMutation({
    mutationFn: () => {
      const data = {
        section_id: Number(sectionId),
        name: name.trim(),
        brand: emptyToNull(brand),
        model: emptyToNull(model),
        serial_number: emptyToNull(serial),
        notes: emptyToNull(notes),
        is_active: active,
        procedure_ids: procIds,
      };
      return equipment ? equipmentService.update(equipment.id, data) : equipmentService.create(data);
    },
    onSuccess: () => {
      toast.success(equipment ? 'Equipo actualizado' : 'Equipo creado');
      qc.invalidateQueries({ queryKey: ['equipment'] });
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!sectionId) return setError('Selecciona la sección');
    if (name.trim().length < 2) return setError('Escribe el nombre del equipo');
    setError(null);
    save.mutate();
  };

  const toggle = (id: number) => setProcIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={equipment ? 'Editar equipo' : 'Nuevo equipo'}
      size="lg"
      busy={save.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="equipment-form" className="btn-primary" disabled={save.isPending}>
            Guardar
          </button>
        </>
      }
    >
      <form id="equipment-form" onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Sección"
            required
            value={sectionId}
            onChange={(v) => {
              setSectionId(v);
              setProcIds([]);
            }}
            placeholder="Selecciona…"
            options={sections.map((s) => ({ value: s.id, label: s.name }))}
          />
          <FormField label="Nombre" required value={name} onChange={setName} placeholder="Ej.: Analizador de química" />
          <FormField label="Marca" value={brand} onChange={setBrand} />
          <FormField label="Modelo" value={model} onChange={setModel} />
          <FormField label="Número de serie" value={serial} onChange={setSerial} />
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Activo
          </label>
        </div>
        <FormField label="Observaciones" multiline rows={2} value={notes} onChange={setNotes} />
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-slate-700">Procedimientos que procesa ({procIds.length})</legend>
          {!sectionId && <p className="text-sm text-slate-500">Selecciona primero la sección.</p>}
          {procedures.data && !procedures.data.length && <p className="text-sm text-slate-500">La sección no tiene procedimientos.</p>}
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
            {(procedures.data ?? []).map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={procIds.includes(p.id)} onChange={() => toggle(p.id)} />
                <span className="font-mono text-xs text-slate-500">{p.cups_code}</span> {p.name}
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p className="text-sm text-danger-700">{error}</p>}
      </form>
    </Modal>
  );
}

/** Equipos por sección y los procedimientos que procesa cada uno. */
export default function EquipmentPage() {
  const [section, setSection] = useState('');
  const [editing, setEditing] = useState<Equipment | null>(null);
  const [open, setOpen] = useState(false);
  const { data: sections = [] } = useSections();
  const equipment = useQuery({
    queryKey: ['equipment', section],
    queryFn: async () => (await equipmentService.list(section ? Number(section) : undefined)).data,
  });

  const columns: Column<Equipment>[] = [
    {
      key: 'name',
      header: 'Equipo',
      sortValue: (e) => e.name,
      render: (e) => (
        <div>
          <p className="font-medium text-slate-900">{e.name}</p>
          <p className="text-xs text-slate-500">{[e.brand, e.model, e.serial_number && `S/N ${e.serial_number}`].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    { key: 'section', header: 'Sección', sortValue: (e) => e.section ?? '', render: (e) => e.section ?? '—' },
    {
      key: 'procs',
      header: 'Procedimientos',
      render: (e) =>
        e.procedures.length ? (
          <span className="text-xs" title={e.procedures.map((p) => `${p.cups_code} ${p.name}`).join('\n')}>
            {e.procedures.slice(0, 3).map((p) => p.name).join(', ')}
            {e.procedures.length > 3 ? ` y ${e.procedures.length - 3} más` : ''}
          </span>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    { key: 'active', header: 'Estado', render: (e) => <ActiveBadge active={e.is_active} /> },
    {
      key: 'edit',
      header: '',
      align: 'right',
      render: (e) => (
        <button
          type="button"
          className="btn-ghost px-2 py-1 text-xs"
          onClick={() => {
            setEditing(e);
            setOpen(true);
          }}
        >
          <Pencil className="h-4 w-4" aria-hidden /> Editar
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Equipos"
        description="Equipos de cada sección y los exámenes que procesan."
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden /> Nuevo equipo
          </button>
        }
      />
      <div>
        <DataTable
          data={equipment.data}
          columns={columns}
          rowKey={(e) => e.id}
          loading={equipment.isLoading}
          emptyMessage="No hay equipos registrados"
          searchText={(e) => `${e.name} ${e.brand ?? ''} ${e.model ?? ''} ${e.serial_number ?? ''}`}
          toolbar={
            <SelectField value={section} onChange={setSection} placeholder="Todas las secciones" aria-label="Sección" options={sections.map((s) => ({ value: s.id, label: s.name }))} />
          }
        />
      </div>
      <EquipmentModal open={open} onClose={() => setOpen(false)} equipment={editing} />
    </div>
  );
}
