import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useRegisterExam } from '@/hooks/useCosting';
import { useActiveContracts } from '@/hooks/useProcedures';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import { formatCOP, formatNumber } from '@/lib/format';
import type { ProcedureDetail } from '@/types';

interface RegisterExamModalProps {
  open: boolean;
  onClose: () => void;
  procedure: ProcedureDetail;
}

export default function RegisterExamModal({ open, onClose, procedure }: RegisterExamModalProps) {
  const [contractId, setContractId] = useState('');
  const [patient, setPatient] = useState('');
  const [notes, setNotes] = useState('');
  const { data: contracts = [] } = useActiveContracts(open);
  const register = useRegisterExam();

  useEffect(() => {
    if (open) {
      setContractId('');
      setPatient('');
      setNotes('');
    }
  }, [open]);

  const required = procedure.recipe.items.filter((i) => i.is_required);
  const missing = required.filter((i) => i.available_stock < i.quantity_per_test);
  const canRegister = required.length > 0 && missing.length === 0;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canRegister) return;
    try {
      const exam = await register.mutateAsync({
        procedure_id: procedure.id,
        contract_id: contractId ? Number(contractId) : null,
        patient_identifier: emptyToNull(patient),
        notes: emptyToNull(notes),
      });
      toast.success(`Examen registrado. Costo: ${formatCOP(exam.total_cost)}`);
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo registrar el examen'));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={register.isPending}
      size="lg"
      title="Registrar examen realizado"
      description={`${procedure.cups_code} · ${procedure.name}`}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={register.isPending}>
            Cancelar
          </button>
          <button type="submit" form="exam-form" className="btn-primary" disabled={register.isPending || !canRegister}>
            {register.isPending ? 'Registrando…' : 'Registrar examen'}
          </button>
        </>
      }
    >
      <form id="exam-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        {required.length === 0 ? (
          <p className="flex gap-2 rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            Este procedimiento no tiene insumos obligatorios. Configura su receta antes de registrar exámenes.
          </p>
        ) : (
          <div>
            <p className="mb-2 text-sm font-medium text-slate-700">Se descontará del inventario (lote que vence primero):</p>
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
              {required.map((i) => {
                const short = i.available_stock < i.quantity_per_test;
                return (
                  <li key={i.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className={short ? 'text-danger-700' : 'text-slate-700'}>{i.product_name}</span>
                    <span className="whitespace-nowrap tabular-nums text-slate-600">
                      {formatNumber(i.quantity_per_test)} {i.unit_abbreviation}
                      {short && (
                        <span className="ml-2 text-xs font-medium text-danger-700">
                          (hay {formatNumber(i.available_stock)})
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            {missing.length > 0 && (
              <p className="mt-2 flex gap-2 text-sm text-danger-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                No hay stock suficiente. Registra la entrada de los insumos faltantes primero.
              </p>
            )}
          </div>
        )}

        <SelectField
          label="Contrato / EPS"
          value={contractId}
          onChange={setContractId}
          placeholder="Particular / sin contrato"
          options={contracts.map((c) => ({
            value: c.id,
            label: c.contract_number ? `${c.entity_name} — ${c.contract_number}` : c.entity_name,
          }))}
          hint="Con contrato se guarda la tarifa pactada y el margen del examen"
        />
        <FormField
          label="Identificador del paciente (anonimizado)"
          value={patient}
          onChange={setPatient}
          maxLength={50}
          placeholder="Ej.: número de orden o de muestra"
          hint="No escribas cédula ni nombre: usa el código de orden o de muestra."
        />
        <FormField label="Observaciones" multiline value={notes} onChange={setNotes} />
      </form>
    </Modal>
  );
}
