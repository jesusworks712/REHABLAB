import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
import { useAddRate, useUpdateRate } from '@/hooks/useContracts';
import { useProcedures } from '@/hooks/useProcedures';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import { formatCOP } from '@/lib/format';
import type { ContractRate } from '@/types';

interface RateModalProps {
  open: boolean;
  onClose: () => void;
  contractId: number;
  /** Si viene, se edita esa tarifa; si no, se agrega una */
  rate: ContractRate | null;
  existingProcedureIds: number[];
}

export default function RateModal({ open, onClose, contractId, rate, existingProcedureIds }: RateModalProps) {
  const [search, setSearch] = useState('');
  const [procedureId, setProcedureId] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{ procedure?: string; amount?: string }>({});
  const add = useAddRate(contractId);
  const update = useUpdateRate();
  const saving = add.isPending || update.isPending;
  const procedures = useProcedures({ search: search || undefined, per_page: 30 });

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setProcedureId('');
    setAmount(rate ? String(rate.agreed_rate) : '');
    setNotes(rate?.notes ?? '');
    setErrors({});
  }, [open, rate]);

  const available = (procedures.data?.data ?? []).filter((p) => !existingProcedureIds.includes(p.id));
  const selected = available.find((p) => String(p.id) === procedureId);
  const value = parseDecimal(amount);
  const cost = rate ? rate.current_cost : selected?.estimated_cost;
  const preview = cost != null && value && !Number.isNaN(value) ? value - cost : null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const e: typeof errors = {};
    if (!rate && !procedureId) e.procedure = 'Selecciona el procedimiento';
    if (value == null || Number.isNaN(value) || value <= 0) e.amount = 'Escribe una tarifa mayor que cero';
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    try {
      if (rate) {
        await update.mutateAsync({ id: rate.id, agreed_rate: value as number, notes: emptyToNull(notes) });
        toast.success('Tarifa actualizada');
      } else {
        await add.mutateAsync({ procedure_id: Number(procedureId), agreed_rate: value as number, notes: emptyToNull(notes) });
        toast.success('Tarifa agregada');
      }
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo guardar la tarifa'));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={saving}
      title={rate ? 'Editar tarifa' : 'Agregar tarifa'}
      description={rate ? `${rate.cups_code} · ${rate.procedure_name}` : 'Valor que paga la EPS por cada examen'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" form="rate-form" className="btn-primary" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar'}
          </button>
        </>
      }
    >
      <form id="rate-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        {!rate && (
          <div className="space-y-2">
            <SearchInput value={search} onChange={setSearch} placeholder="Buscar por código CUPS o nombre…" label="Buscar procedimiento" />
            <SelectField
              label="Procedimiento"
              required
              value={procedureId}
              onChange={(v) => {
                setProcedureId(v);
                setErrors((prev) => ({ ...prev, procedure: undefined }));
              }}
              placeholder={procedures.isFetching ? 'Buscando…' : available.length ? 'Selecciona…' : 'Sin resultados'}
              options={available.map((p) => ({ value: p.id, label: `${p.cups_code} — ${p.name}` }))}
              error={errors.procedure}
              size={Math.min(6, Math.max(2, available.length + 1))}
            />
          </div>
        )}
        <FormField
          label="Tarifa pactada (COP)"
          required
          inputMode="decimal"
          value={amount}
          onChange={(v) => {
            setAmount(v);
            setErrors((prev) => ({ ...prev, amount: undefined }));
          }}
          error={errors.amount}
          hint={rate ? 'Los exámenes ya registrados conservan la tarifa que se cobró' : undefined}
        />
        {preview != null && cost != null && cost > 0 && (
          <p className={`rounded-lg px-3 py-2 text-sm ${preview < 0 ? 'bg-danger-50 text-danger-700' : 'bg-primary-50 text-primary-800'}`}>
            Costo estimado actual {formatCOP(cost)} → margen {formatCOP(preview)} ({((preview / (value as number)) * 100).toFixed(1).replace('.', ',')} %)
            {preview < 0 && ' — esta tarifa da pérdida'}
          </p>
        )}
        <FormField label="Notas" value={notes} onChange={setNotes} />
      </form>
    </Modal>
  );
}
