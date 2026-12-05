import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, FileSignature, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import MonthPicker, { currentMonth, shiftMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDateTime, formatNumber, todayBogota, formatDate } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { downloadFile } from '@/services/api';
import { reconciliationService } from '@/services/labApi';
import type { JustificationCategory, ReconRow } from '@/types';

const STATUS: Record<ReconRow['status'], { label: string; tone: BadgeTone }> = {
  ok: { label: 'Dentro de tolerancia', tone: 'success' },
  pendiente: { label: 'Por justificar', tone: 'warning' },
  justificada: { label: 'Justificada', tone: 'info' },
};

const pct = (v: number | null) => (v == null ? '—' : `${v.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`);

/**
 * Conciliación mensual: consumo esperado (producción × receta) contra las salidas reales.
 * No hace ajustes automáticos: muestra la diferencia y pide justificarla.
 */
export default function ReconciliationPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const canEdit = permissions.production(user?.role);
  const [month, setMonth] = useState(shiftMonth(currentMonth(), -1));
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<ReconRow | null>(null);
  const [downloading, setDownloading] = useState(false);
  const downloadActa = async () => {
    const [y, m] = splitMonth(month);
    setDownloading(true);
    try {
      const name = await downloadFile(`/reconciliation/${y}/${m}/report/pdf`, {}, `acta_hallazgos_${month}.pdf`);
      toast.success(`Acta descargada: ${name}`);
    } catch (e) {
      toast.error(getErrorMessage(e, 'No se pudo generar el acta en PDF'));
    } finally {
      setDownloading(false);
    }
  };
  const [category, setCategory] = useState<JustificationCategory | ''>('');
  const [text, setText] = useState('');
  const [year, m] = splitMonth(month);

  const recon = useQuery({
    queryKey: ['reconciliation', month],
    queryFn: async () => (await reconciliationService.get(year, m)).data,
  });
  const r = recon.data;
  const closed = r?.period_status === 'cerrado';

  const generate = useMutation({
    mutationFn: () => reconciliationService.generate(year, m),
    onSuccess: ({ data }) => {
      qc.setQueryData(['reconciliation', month], data);
      qc.invalidateQueries({ queryKey: ['periods'] });
      toast.success('Conciliación generada. Las justificaciones anteriores se conservaron.');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const justify = useMutation({
    mutationFn: () => reconciliationService.justify(editing!.id, category as JustificationCategory, text.trim()),
    onSuccess: () => {
      toast.success('Justificación guardada');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['reconciliation', month] });
      qc.invalidateQueries({ queryKey: ['periods'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const columns: Column<ReconRow>[] = [
    {
      key: 'product',
      header: 'Producto',
      sortValue: (x) => x.product_name,
      render: (x) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{x.product_name}</p>
          <p className="text-xs text-slate-500">{[x.internal_code, x.section, x.unit].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    { key: 'expected', header: 'Esperado', align: 'right', sortValue: (x) => x.expected, render: (x) => <span className="tabular-nums">{formatNumber(x.expected)}</span> },
    { key: 'actual', header: 'Salidas reales', align: 'right', sortValue: (x) => x.actual, render: (x) => <span className="tabular-nums">{formatNumber(x.actual)}</span> },
    {
      key: 'diff',
      header: 'Diferencia',
      align: 'right',
      sortValue: (x) => Math.abs(x.difference),
      render: (x) => (
        <span className={x.within_tolerance ? 'tabular-nums' : 'font-semibold tabular-nums text-warning-700'}>
          {x.difference > 0 ? '+' : ''}
          {formatNumber(x.difference)}
          <span className="block text-xs font-normal text-slate-500">{pct(x.difference_pct)}</span>
        </span>
      ),
    },
    {
      key: 'value',
      header: 'Valor',
      align: 'right',
      hideOnMobile: true,
      sortValue: (x) => Math.abs(x.difference_value ?? 0),
      render: (x) => (x.difference_value == null ? <span className="text-slate-400">—</span> : <span className="tabular-nums">{formatCOP(x.difference_value)}</span>),
    },
    {
      key: 'status',
      header: 'Estado',
      sortValue: (x) => x.status,
      render: (x) => (
        <div className="flex max-w-xs flex-col items-start gap-1">
          <Badge tone={STATUS[x.status].tone}>{STATUS[x.status].label}</Badge>
          {x.justification && (
            <span className="text-xs text-slate-600">
              <strong>{x.justification_label}:</strong> {x.justification}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (x) =>
        canEdit && !closed && !x.within_tolerance ? (
          <button
            type="button"
            className="btn-secondary px-2 py-1 text-xs"
            onClick={() => {
              setCategory(x.justification_category ?? '');
              setText(x.justification ?? '');
              setEditing(x);
            }}
          >
            {x.justification ? 'Editar' : 'Justificar'}
          </button>
        ) : null,
    },
  ];

  const rows = (r?.rows ?? []).filter((x) => !filter || x.status === filter);
  const findings = (r?.rows ?? []).filter((x) => !x.within_tolerance);

  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <PageHeader
          title="Conciliación mensual"
          description={`Consumo esperado (producción × receta) contra las salidas reales del inventario. Diferencia = real − esperado; tolerancia ±${r?.tolerance_pct ?? 5} %. No se hacen ajustes automáticos.`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {r?.generated && (
                <>
                  <button type="button" className="btn-ghost" onClick={() => window.print()}>
                    <FileSignature className="h-4 w-4" aria-hidden /> Imprimir
                  </button>
                  <button type="button" className="btn-secondary" disabled={downloading} onClick={downloadActa}>
                    <FileDown className="h-4 w-4" aria-hidden /> {downloading ? 'Generando PDF…' : 'Descargar acta PDF'}
                  </button>
                </>
              )}
              {canEdit && !closed && (
                <button type="button" className="btn-primary" disabled={generate.isPending} onClick={() => generate.mutate()}>
                  <RefreshCw className="h-4 w-4" aria-hidden /> {generate.isPending ? 'Generando…' : r?.generated ? 'Regenerar' : 'Generar'}
                </button>
              )}
            </div>
          }
        />
      </div>

      <div className="flex flex-wrap items-end gap-4 print:hidden">
        <MonthPicker value={month} onChange={setMonth} max={currentMonth()} />
        {r && <Badge tone={closed ? 'danger' : 'success'}>Período {closed ? 'cerrado' : r.period_status}</Badge>}
      </div>

      {recon.isError && <p className="text-sm text-danger-700">{getErrorMessage(recon.error)}</p>}
      {r && !r.generated && (
        <div className="card p-8 text-center text-sm text-slate-500 print:hidden">
          La conciliación de {r.label} no se ha generado. {canEdit ? 'Usa «Generar» cuando la producción del mes esté completa.' : ''}
        </div>
      )}

      {r?.generated && (
        <>
          <div className="flex flex-wrap gap-2 text-sm print:hidden">
            <Badge tone="neutral">{r.summary.products} productos</Badge>
            <Badge tone="warning">{r.summary.pending} por justificar</Badge>
            <Badge tone="info">{r.summary.justified} justificadas</Badge>
            <Badge tone="neutral">Exceso de consumo {formatCOP(r.summary.excess_value)}</Badge>
            <Badge tone="neutral">Consumo menor al esperado {formatCOP(r.summary.deficit_value)}</Badge>
          </div>
          <div className="print:hidden">
            <DataTable
              data={rows}
              columns={columns}
              rowKey={(x) => x.id}
              loading={recon.isLoading}
              pageSize={50}
              searchText={(x) => `${x.product_name} ${x.section ?? ''}`}
              toolbar={
                <SelectField
                  value={filter}
                  onChange={setFilter}
                  placeholder="Todos"
                  aria-label="Estado"
                  options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))}
                />
              }
            />
          </div>

          {/* Acta para imprimir (o guardar como PDF desde el navegador) */}
          <section className="hidden text-sm text-black print:block">
            <h1 className="text-xl font-bold">Acta de hallazgos de conciliación de inventario</h1>
            <p className="mt-1">Rehabilitar Laboratorio Clínico S.A.S. · Popayán, Cauca</p>
            <p>
              Período: <strong>{r.label}</strong> · Fecha del acta: {formatDate(todayBogota())} · Tolerancia ±{r.tolerance_pct} %
            </p>
            <p className="mt-3">
              Se compararon {r.summary.products} productos. {findings.length} presentan diferencias fuera de tolerancia ({r.summary.justified} justificadas,{' '}
              {r.summary.pending} sin justificar). Valor del exceso de consumo: {formatCOP(r.summary.excess_value)}; consumo menor al esperado:{' '}
              {formatCOP(r.summary.deficit_value)}.
            </p>
            <table className="mt-4 w-full border-collapse text-xs">
              <thead>
                <tr>
                  {['Producto', 'Esperado', 'Real', 'Diferencia', 'Valor', 'Causa', 'Justificación', 'Responsable'].map((h) => (
                    <th key={h} className="border border-black px-1.5 py-1 text-left">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {findings.map((x) => (
                  <tr key={x.id}>
                    <td className="border border-black px-1.5 py-1">{x.product_name}</td>
                    <td className="border border-black px-1.5 py-1 text-right">{formatNumber(x.expected)}</td>
                    <td className="border border-black px-1.5 py-1 text-right">{formatNumber(x.actual)}</td>
                    <td className="border border-black px-1.5 py-1 text-right">
                      {formatNumber(x.difference)} ({pct(x.difference_pct)})
                    </td>
                    <td className="border border-black px-1.5 py-1 text-right">{x.difference_value == null ? '—' : formatCOP(x.difference_value)}</td>
                    <td className="border border-black px-1.5 py-1">{x.justification_label ?? 'Sin justificar'}</td>
                    <td className="border border-black px-1.5 py-1">{x.justification ?? ''}</td>
                    <td className="border border-black px-1.5 py-1">
                      {x.justified_by ?? ''}
                      {x.justified_at ? ` · ${formatDateTime(x.justified_at)}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-16 grid grid-cols-2 gap-16">
              <div className="border-t border-black pt-1">Coordinación del laboratorio</div>
              <div className="border-t border-black pt-1">Gerencia / Auditoría</div>
            </div>
          </section>
        </>
      )}

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title="Justificar diferencia"
        description={
          editing
            ? `${editing.product_name}: esperado ${formatNumber(editing.expected)}, real ${formatNumber(editing.actual)} (${editing.difference > 0 ? '+' : ''}${formatNumber(editing.difference)}).`
            : undefined
        }
        busy={justify.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>
              Cancelar
            </button>
            <button type="button" className="btn-primary" disabled={!category || text.trim().length < 5 || justify.isPending} onClick={() => justify.mutate()}>
              Guardar
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <SelectField
            label="Causa"
            required
            value={category}
            onChange={(v) => setCategory(v as JustificationCategory)}
            placeholder="Selecciona…"
            options={(r?.categories ?? []).map((c) => ({ value: c.value, label: c.label }))}
          />
          <FormField label="Explicación" required multiline rows={4} value={text} onChange={setText} hint="Mínimo 5 caracteres. Queda en la auditoría y en el acta." />
        </div>
      </Modal>
    </div>
  );
}
