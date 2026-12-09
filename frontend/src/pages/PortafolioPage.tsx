import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useSearchParams } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import MonthPicker, { currentMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { productService } from '@/services/api';
import { enterpriseService } from '@/services/enterpriseApi';
import type { PortafolioRow } from '@/types';

import { SourceBadge } from './ProductionSummaryPage';

const num = (v: number | null | undefined) => (v == null ? '—' : formatNumber(v));
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Selector de sección compartido por PORTAFOLIO, plan de compras y catálogo CUPS. */
export function SectionSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const sections = useQuery({ queryKey: ['sections'], queryFn: async () => (await productService.sections()).data, staleTime: 300_000 });
  return (
    <select className="input w-auto" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Sección">
      <option value="">Todas las secciones</option>
      {sections.data?.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
}

/** Controles por mes del examen, editable en línea (guarda al salir del campo). */
function ControlsCell({ row, editable, period }: { row: PortafolioRow; editable: boolean; period: string }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(String(row.controls));
  const save = useMutation({
    mutationFn: (n: number) => enterpriseService.updateCups(row.procedure_id, { monthly_controls: n }),
    onSuccess: () => {
      toast.success(`Controles de ${row.cups} actualizados`);
      qc.invalidateQueries({ queryKey: ['enterprise', 'portafolio', period] });
      qc.invalidateQueries({ queryKey: ['enterprise', 'plan'] });
    },
    onError: (e) => {
      setValue(String(row.controls));
      toast.error(getErrorMessage(e));
    },
  });
  if (!editable) return <span className="tabular-nums">{num(row.controls)}</span>;
  return (
    <input
      type="number"
      min={0}
      inputMode="numeric"
      className="input w-20 px-2 py-1 text-right tabular-nums"
      value={value}
      aria-label={`Controles por mes de ${row.cups}`}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 0) return setValue(String(row.controls));
        if (n !== row.controls) save.mutate(n);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/**
 * PORTAFOLIO por examen, como la hoja de Elizabeth: pruebas de los meses base anteriores al mes
 * destino (12 por defecto), suma, promedio de los meses con datos, + margen, controles y consumo
 * total para los días de cobertura (37 = 1 mes y 1 semana). Los exámenes remitidos no consumen.
 */
export default function PortafolioPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const period = params.get('periodo') ?? currentMonth();
  const [section, setSection] = useState('');
  const [search, setSearch] = useState('');
  const editable = permissions.settings(user?.role);

  const data = useQuery({
    queryKey: ['enterprise', 'portafolio', period, section],
    queryFn: async () => (await enterpriseService.portafolio(period, section ? Number(section) : undefined)).data,
  });
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data.data?.rows ?? []).filter((r) => !q || `${r.cups} ${r.name}`.toLowerCase().includes(q));
  }, [data.data, search]);

  const exportXlsx = async () => {
    try {
      await enterpriseService.portafolioXlsx(period, section ? Number(section) : undefined);
    } catch (e) {
      toast.error(await blobErrorMessage(e, 'No se pudo descargar el Excel'));
    }
  };

  const d = data.data;
  let lastSection: string | null | undefined;
  return (
    <div className="space-y-6">
      <PageHeader
        title="PORTAFOLIO"
        description={
          data.data
            ? `Pruebas por examen de los ${data.data.parameters.base_months} meses anteriores al mes destino. Consumo total = (promedio de los meses con datos + ${data.data.parameters.safety_percent} % + controles) para ${data.data.parameters.coverage_days} días.`
            : 'Pruebas por examen de los meses anteriores al mes destino.'
        }
        actions={
          <button type="button" className="btn-secondary" onClick={exportXlsx} disabled={!d?.rows.length}>
            <Download className="h-4 w-4" aria-hidden /> Exportar Excel
          </button>
        }
      />
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <MonthPicker label="Mes destino (pedido para)" value={period} onChange={(v) => setParams({ periodo: v })} />
        <SectionSelect value={section} onChange={setSection} />
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar CUPS o examen…" />
        <Link to={`/produccion/plan-compras?periodo=${period}`} className="ml-auto text-sm font-medium text-primary-700 hover:underline">
          Ver plan de compras de este mes
        </Link>
      </div>

      {data.isLoading ? (
        <PageSkeleton label="Calculando el PORTAFOLIO…" />
      ) : data.isError ? (
        <p className="card p-5 text-sm text-danger-700">{getErrorMessage(data.error)}</p>
      ) : d && (
        <>
          <div className="flex flex-wrap gap-2 text-sm">
            {d.months.map((m) => (
              <span key={m.period} className="inline-flex items-center gap-1.5">
                <span className="font-medium text-ink">{m.label}:</span> <SourceBadge source={m.source} />
              </span>
            ))}
          </div>
          {d.months_with_data === 0 ? (
            <p className="card p-6 text-center text-sm text-muted">
              No hay producción en los {d.parameters.base_months} meses anteriores a {d.label}. <Link to="/produccion/enterprise" className="text-primary-700 hover:underline">Importa los informes de Enterprise</Link>.
            </p>
          ) : (
            <div className="card relative overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="px-3 py-2">CUPS</th>
                    <th className="px-3 py-2">Examen</th>
                    {d.months.map((m) => (
                      <th key={m.period} className="px-3 py-2 text-right">
                        {m.label}
                      </th>
                    ))}
                    <th className="px-3 py-2 text-right">Suma</th>
                    <th className="px-3 py-2 text-right" title={`Promedio de ${d.avg_months.join(', ')}`}>
                      Promedio
                    </th>
                    <th className="px-3 py-2 text-right">+{d.parameters.safety_percent}&nbsp;%</th>
                    <th className="px-3 py-2 text-right">Controles</th>
                    <th className="px-3 py-2 text-right" title={`Para ${d.parameters.coverage_days} días`}>Consumo total</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const header = r.section !== lastSection;
                    lastSection = r.section;
                    return (
                      <FragmentRow key={r.procedure_id} header={header ? r.section ?? 'Sin sección' : null} span={d.months.length + 7}>
                        <tr className="border-t border-slate-100 hover:bg-slate-50">
                          <td className="px-3 py-1.5 font-mono text-xs">{r.cups}</td>
                          <td className="max-w-xs px-3 py-1.5">
                            <span className="line-clamp-2">{r.name}</span>
                            {r.needs_review && <Badge tone="warning">Por revisar</Badge>}
                            {!r.processed_in_lab && <Badge tone="neutral">Se remite</Badge>}
                          </td>
                          {r.months.map((m) => (
                            <td key={m.period} className="px-3 py-1.5 text-right tabular-nums text-slate-600">
                              {num(m.value)}
                            </td>
                          ))}
                          <td className="px-3 py-1.5 text-right tabular-nums">{num(r.sum_5_months)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{num(r.avg_3_months)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-600">{num(r.additional_20)}</td>
                          <td className="px-3 py-1.5 text-right">
                            <ControlsCell row={r} editable={editable} period={period} />
                          </td>
                          <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-ink">{num(r.total_month)}</td>
                        </tr>
                      </FragmentRow>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-line font-semibold">
                    <td className="px-3 py-2" colSpan={2 + d.months.length}>
                      {formatNumber(d.totals.exams)} exámenes
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.totals.sum_5_months)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.totals.avg_3_months)}</td>
                    <td />
                    <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.totals.controls)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.totals.total_month)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          <p className="text-xs text-muted">Mes destino: {capital(d.label)}. Los meses sin datos no cuentan en el promedio. Los exámenes que se remiten a otro laboratorio no suman consumo.</p>
        </>
      )}
    </div>
  );
}

function FragmentRow({ header, span, children }: { header: string | null; span: number; children: ReactNode }) {
  return (
    <>
      {header && (
        <tr className="bg-slate-50">
          <th colSpan={span} scope="colgroup" className="px-3 py-1.5 text-left text-xs font-semibold text-slate-700">
            {header}
          </th>
        </tr>
      )}
      {children}
    </>
  );
}
