
import Modal from '@/components/ui/Modal';
import { useExam } from '@/hooks/useCosting';
import { formatCOP, formatDateTime, formatNumber } from '@/lib/format';
import { Skeleton } from '@/components/ui/Skeleton';

/** Trazabilidad de un examen: qué lote de cada insumo se usó y a qué precio. */
interface ExamDetailModalProps {
  examId: number | null;
  onClose: () => void;
  /** 'logs' desde el historial de exámenes */
  source?: 'costing' | 'logs';
}

export default function ExamDetailModal({ examId, onClose, source = 'costing' }: ExamDetailModalProps) {
  const exam = useExam(examId, source);
  const e = exam.data;

  return (
    <Modal open={examId != null} onClose={onClose} size="lg" title={`Examen #${examId ?? ''}`} description={e ? formatDateTime(e.performed_at) : undefined}>
      {!e ? (
        <div role="status" className="space-y-3 py-2">
          <span className="sr-only">Cargando…</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3.5 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        <div className="space-y-5 text-sm">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-slate-500">Paciente</dt>
              <dd className="font-medium">{e.patient_identifier ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Contrato</dt>
              <dd className="font-medium">{e.entity_name ?? 'Particular'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Registrado por</dt>
              <dd className="font-medium">{e.performed_by ?? '—'}</dd>
            </div>
          </dl>

          <div>
            <h3 className="mb-2 font-medium text-slate-800">Insumos consumidos</h3>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Insumo</th>
                    <th className="px-3 py-2">Lote</th>
                    <th className="px-3 py-2 text-right">Cantidad</th>
                    <th className="px-3 py-2 text-right">Costo unit.</th>
                    <th className="px-3 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {e.consumption.map((c) => (
                    <tr key={`${c.lot_id}-${c.product_id}`}>
                      <td className="px-3 py-2">{c.product_name}</td>
                      <td className="px-3 py-2 font-mono text-xs">{c.lot_number}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatNumber(c.quantity_consumed)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCOP(c.unit_cost)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCOP(c.total_cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <dl className="space-y-1 rounded-lg bg-slate-50 p-4">
            {[
              ['Insumos directos', e.direct_material_cost],
              ['Mano de obra', e.labor_cost],
              ['Costos indirectos', e.overhead_cost],
            ].map(([label, value]) => (
              <div key={label as string} className="flex justify-between">
                <dt className="text-slate-600">{label}</dt>
                <dd className="tabular-nums">{formatCOP(value as number)}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold">
              <dt>Costo total</dt>
              <dd className="tabular-nums">{formatCOP(e.total_cost)}</dd>
            </div>
            {e.agreed_rate != null && (
              <>
                <div className="flex justify-between">
                  <dt className="text-slate-600">Tarifa pactada</dt>
                  <dd className="tabular-nums">{formatCOP(e.agreed_rate)}</dd>
                </div>
                <div className={`flex justify-between font-medium ${(e.margin ?? 0) < 0 ? 'text-danger-700' : 'text-success-700'}`}>
                  <dt>Margen</dt>
                  <dd className="tabular-nums">
                    {formatCOP(e.margin)} ({formatNumber(e.margin_percentage)}%)
                  </dd>
                </div>
              </>
            )}
          </dl>
          <p className="text-xs text-slate-500">Costo calculado y guardado al momento del registro; no cambia si después cambian los precios.</p>
        </div>
      )}
    </Modal>
  );
}
