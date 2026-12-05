import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, Loader2, Microscope } from 'lucide-react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import clsx from 'clsx';

import ExamDetailModal from '@/components/costing/ExamDetailModal';
import Combobox from '@/components/ui/Combobox';
import FormField from '@/components/ui/FormField';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { useExamPreview, useRegisterExams } from '@/hooks/useProcedureLogs';
import { useActiveContracts, useProcedures } from '@/hooks/useProcedures';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import { LAB_TIMEZONE, formatCOP, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import type { ExamBatchResult } from '@/types';

const MAX_QUANTITY = 50;

/** Fecha y hora actual de Bogotá para un <input type="datetime-local"> (YYYY-MM-DDTHH:mm). */
function nowBogotaLocal(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: LAB_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date())
    .replace(' ', 'T');
}

/** Colombia no tiene horario de verano: siempre UTC−5. */
const toBogotaIso = (local: string) => `${local}:00-05:00`;

export default function ExamRegistrationPage() {
  const { user } = useAuth();
  const canRegister = permissions.registerExams(user?.role);
  const showFinance = permissions.viewFinance(user?.role);

  const [procedureId, setProcedureId] = useState<number | null>(null);
  const [contractId, setContractId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [performedAt, setPerformedAt] = useState(nowBogotaLocal);
  const [dateTouched, setDateTouched] = useState(false);
  const [patient, setPatient] = useState('');
  const [notes, setNotes] = useState('');
  const [result, setResult] = useState<ExamBatchResult | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);

  const { data: procedurePage } = useProcedures({ per_page: 200 });
  const { data: contracts = [] } = useActiveContracts();
  const register = useRegisterExams();

  const qty = Number(quantity);
  const qtyError =
    !Number.isInteger(qty) || qty < 1 ? 'Debe ser un número entero mayor que 0' : qty > MAX_QUANTITY ? `Máximo ${MAX_QUANTITY} por registro` : undefined;
  // Sin tocar la fecha se registra "ahora" (hora del servidor)
  const performedIso = dateTouched && performedAt ? toBogotaIso(performedAt) : null;

  // Se debouncea el texto (no el objeto, que cambia de identidad en cada render)
  const previewKey = useDebounce(
    JSON.stringify({
      procedure_id: procedureId,
      contract_id: contractId ? Number(contractId) : null,
      quantity: qtyError ? 1 : qty,
      performed_at: performedIso,
    }),
    300,
  );
  const preview = useExamPreview(useMemo(() => JSON.parse(previewKey), [previewKey]));
  const p = preview.data;
  const previewMatches = p && p.procedure_id === procedureId;

  const procedureOptions = useMemo(
    () =>
      (procedurePage?.data ?? [])
        .filter((pr) => pr.is_active)
        .map((pr) => ({ value: pr.id, label: pr.name, detail: pr.cups_code })),
    [procedurePage],
  );

  const missing = previewMatches ? p.items.filter((i) => !i.sufficient) : [];
  const ready = !!procedureId && !!contractId && !qtyError && !!previewMatches && p.can_register && !preview.isFetching;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !procedureId) return;
    try {
      const res = await register.mutateAsync({
        procedure_id: procedureId,
        contract_id: Number(contractId),
        patient_id: emptyToNull(patient),
        quantity: qty,
        performed_at: performedIso,
        notes: emptyToNull(notes),
      });
      setResult(res);
      toast.success(res.count === 1 ? 'Examen registrado' : `${res.count} exámenes registrados`);
      setQuantity('1');
      setPatient('');
      setNotes('');
      setDateTouched(false);
      setPerformedAt(nowBogotaLocal());
    } catch (error) {
      toast.error(getErrorMessage(error, 'No se pudo registrar'));
    }
  };

  if (!canRegister) {
    return <div className="py-20 text-center text-slate-600">Tu rol no puede registrar exámenes.</div>;
  }

  return (
    <>
      <PageHeader
        title="Registrar examen"
        description="Descuenta los insumos de la receta por FEFO (primero el lote que vence primero) y guarda el costo real."
        actions={
          <Link to="/exams/history" className="btn-secondary">
            <ClipboardList className="h-4 w-4" aria-hidden />
            Historial
          </Link>
        }
      />

      {result && <RegistrationResult result={result} showFinance={showFinance} onDetail={setDetailId} onClose={() => setResult(null)} />}

      <div className="grid gap-5 lg:grid-cols-5">
        <form onSubmit={handleSubmit} noValidate className="card space-y-4 p-5 lg:col-span-3">
          <Combobox
            label="Procedimiento"
            required
            value={procedureId}
            onChange={setProcedureId}
            options={procedureOptions}
            placeholder="Buscar por código CUPS o nombre…"
          />
          <SelectField
            label="Contrato / EPS"
            required
            value={contractId}
            onChange={setContractId}
            placeholder="Selecciona el contrato"
            options={contracts.map((c) => ({
              value: c.id,
              label: c.contract_number ? `${c.entity_name} — ${c.contract_number}` : c.entity_name,
            }))}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="Cantidad"
              type="number"
              min={1}
              max={MAX_QUANTITY}
              step={1}
              required
              value={quantity}
              onChange={setQuantity}
              error={qtyError}
              hint={qty > 1 && !qtyError ? `Se crearán ${qty} registros, cada uno con su consumo` : undefined}
            />
            <FormField
              label="Fecha y hora"
              type="datetime-local"
              required
              value={performedAt}
              max={nowBogotaLocal()}
              onChange={(v) => {
                setPerformedAt(v);
                setDateTouched(true);
              }}
              hint="Hora de Colombia"
            />
          </div>
          <FormField
            label="Identificación del paciente (opcional)"
            value={patient}
            onChange={setPatient}
            maxLength={50}
            placeholder="Ej.: número de orden o de muestra"
            hint="Preferible el código de orden o de muestra, no la cédula ni el nombre."
          />
          <FormField label="Notas (opcional)" multiline value={notes} onChange={setNotes} maxLength={1000} placeholder="Ej.: Jornada matutina" />

          <button type="submit" className="btn-primary w-full sm:w-auto" disabled={!ready || register.isPending} aria-busy={register.isPending}>
            {register.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Microscope className="h-4 w-4" aria-hidden />}
            {register.isPending ? 'Registrando…' : qty > 1 && !qtyError ? `Registrar ${qty} exámenes` : 'Registrar examen'}
          </button>
        </form>

        <section className="card p-5 lg:col-span-2" aria-live="polite">
          <h2 className="font-semibold text-slate-900">Resumen antes de registrar</h2>
          {!procedureId ? (
            <p className="mt-3 text-sm text-slate-500">Selecciona un procedimiento para ver qué insumos se van a descontar.</p>
          ) : preview.isError ? (
            <p className="mt-3 flex gap-2 text-sm text-danger-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {getErrorMessage(preview.error, 'No se pudo calcular el resumen')}
            </p>
          ) : !previewMatches ? (
            <div className="mt-4 h-40 animate-pulse rounded-lg bg-slate-100" />
          ) : (
            <div className={clsx('mt-3 space-y-4 text-sm', preview.isFetching && 'opacity-60')}>
              <div>
                <p className="mb-2 text-slate-600">Se van a descontar:</p>
                {p.items.length === 0 ? (
                  <p className="text-warning-700">La receta no tiene insumos obligatorios.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {p.items.map((i) => (
                      <li key={i.product_id} className="flex items-start justify-between gap-3 px-3 py-2">
                        <span className={i.sufficient ? 'text-slate-700' : 'font-medium text-danger-700'}>{i.product_name}</span>
                        <span className="whitespace-nowrap tabular-nums text-slate-600">
                          {formatNumber(i.quantity_needed)} {i.unit_abbreviation}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {missing.map((i) => (
                <p key={i.product_id} role="alert" className="flex gap-2 rounded-lg bg-danger-50 px-3 py-2 font-medium text-danger-700">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  No hay suficiente {i.product_name}. Disponible: {formatNumber(i.available_stock)} {i.unit_abbreviation}, necesario:{' '}
                  {formatNumber(i.quantity_needed)} {i.unit_abbreviation}
                </p>
              ))}
              {p.warnings.map((w) => (
                <p key={w} className="flex gap-2 rounded-lg bg-warning-50 px-3 py-2 text-warning-700">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {w}
                </p>
              ))}

              <dl className="space-y-1.5 rounded-lg bg-slate-50 p-4">
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-600">Costo estimado{p.quantity > 1 && ` (${p.quantity} exámenes)`}</dt>
                  <dd className="font-medium tabular-nums">{formatCOP(p.estimated_total_cost)}</dd>
                </div>
                {showFinance && p.contract_id != null && (
                  <>
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-600">Tarifa del contrato</dt>
                      <dd className="tabular-nums">{p.total_rate != null ? formatCOP(p.total_rate) : 'Sin tarifa'}</dd>
                    </div>
                    {p.estimated_margin != null && (
                      <div className={clsx('flex justify-between gap-3 font-semibold', p.estimated_margin < 0 ? 'text-danger-700' : 'text-success-700')}>
                        <dt>Margen estimado</dt>
                        <dd className="tabular-nums">
                          {formatCOP(p.estimated_margin)} ({formatNumber(p.estimated_margin_percentage)}%)
                        </dd>
                      </div>
                    )}
                  </>
                )}
              </dl>
              <p className="text-xs text-slate-500">
                Estimado con el precio promedio de los lotes. El costo real se calcula al registrar, con los lotes que se descuenten.
              </p>
            </div>
          )}
        </section>
      </div>

      <ExamDetailModal examId={detailId} onClose={() => setDetailId(null)} source="logs" />
    </>
  );
}

function RegistrationResult({
  result,
  showFinance,
  onDetail,
  onClose,
}: {
  result: ExamBatchResult;
  showFinance: boolean;
  onDetail: (id: number) => void;
  onClose: () => void;
}) {
  const first = result.exams[0];
  const lotChanges = result.consumption.length > new Set(result.consumption.map((c) => c.product_id)).size;
  return (
    <section className="mb-5 rounded-xl border border-success-500/30 bg-success-50 p-5 shadow-card" role="status">
      <div className="flex items-start justify-between gap-3">
        <div className="flex gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success-700" aria-hidden />
          <div>
            <h2 className="font-semibold text-slate-900">
              {result.count === 1 ? 'Examen registrado' : `${result.count} exámenes registrados`}: {first.cups_code} · {first.procedure_name}
            </h2>
            <p className="mt-1 text-sm text-slate-700">
              Costo real: <strong className="tabular-nums">{formatCOP(result.total_cost)}</strong>
              {result.count > 1 && <span className="text-slate-500"> ({formatCOP(result.total_cost / result.count)} por examen)</span>}
              {showFinance && result.total_margin != null && (
                <>
                  {' · '}Margen:{' '}
                  <strong className={clsx('tabular-nums', result.total_margin < 0 ? 'text-danger-700' : 'text-success-700')}>
                    {formatCOP(result.total_margin)} ({formatNumber(result.margin_percentage)}%)
                  </strong>
                </>
              )}
            </p>
          </div>
        </div>
        <button type="button" className="btn-ghost text-sm" onClick={onClose}>
          Cerrar
        </button>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-xs text-slate-600">
            <tr>
              <th className="py-1.5 pr-3">Insumo</th>
              <th className="py-1.5 pr-3">Lote</th>
              <th className="py-1.5 pr-3 text-right">Cantidad</th>
              {result.count > 1 && <th className="py-1.5 pr-3 text-right">Exámenes</th>}
              <th className="py-1.5 text-right">Costo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {result.consumption.map((c) => (
              <tr key={`${c.product_id}-${c.lot_id}`}>
                <td className="py-1.5 pr-3">{c.product_name}</td>
                <td className="py-1.5 pr-3 font-mono text-xs">{c.lot_number}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{formatNumber(c.quantity_consumed)}</td>
                {result.count > 1 && <td className="py-1.5 pr-3 text-right tabular-nums">{c.exams}</td>}
                <td className="py-1.5 text-right tabular-nums">{formatCOP(c.total_cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lotChanges && <p className="mt-2 text-xs text-slate-500">Un insumo se tomó de más de un lote: se agotó uno y FEFO pasó al siguiente.</p>}
      </div>

      {result.stock_alerts.length > 0 && (
        <div className="mt-4 rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-700">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4" aria-hidden /> Quedaron bajo el stock mínimo:
          </p>
          <ul className="ml-6 mt-1 list-disc">
            {result.stock_alerts.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <Link to="/alertas" className="mt-1 inline-block font-medium underline">
            Ver alertas
          </Link>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {result.count === 1 ? (
          <button type="button" className="btn-secondary" onClick={() => onDetail(first.id)}>
            Ver detalle del examen #{first.id}
          </button>
        ) : (
          <Link to="/exams/history" className="btn-secondary">
            Ver en el historial (#{result.exams[0].id}–#{result.exams[result.exams.length - 1].id})
          </Link>
        )}
      </div>
    </section>
  );
}
