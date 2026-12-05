import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, ShieldCheck, UploadCloud, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useSearchParams } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import Modal from '@/components/ui/Modal';
import MonthPicker, { currentMonth, shiftMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { enterpriseService } from '@/services/enterpriseApi';
import type { EnterpriseImport, EnterpriseImportResult, EnterprisePreview, EnterprisePreviewMonth } from '@/types';

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const NO_INFORMADO = 'No informado';
const orNone = (v: number | null, f: (n: number) => string) => (v == null ? NO_INFORMADO : f(v));

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <p className="text-xs text-slate-600">{label}</p>
      <p className="font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}

/** Zona para soltar el archivo; también funciona con clic o teclado (es un botón). */
function DropZone({ file, onFile, disabled }: { file: File | null; onFile: (f: File) => void; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!f.name.toLowerCase().endsWith('.xlsx')) {
      toast.error('El archivo debe ser .xlsx, tal como lo descarga Enterprise');
      return;
    }
    onFile(f);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!disabled) pick(e.dataTransfer.files?.[0]);
  };
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={clsx(
        'flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors duration-150',
        over ? 'border-accent bg-primary-50' : 'border-line bg-white hover:border-slate-400 hover:bg-slate-50',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-wait disabled:opacity-60',
      )}
    >
      {file ? <FileSpreadsheet className="h-9 w-9 text-success-600" aria-hidden /> : <UploadCloud className="h-9 w-9 text-slate-400" aria-hidden />}
      <span className="font-medium text-ink">{file ? file.name : 'Arrastra aquí el informe de Enterprise'}</span>
      <span className="text-sm text-muted">
        {file ? 'Haz clic para escoger otro archivo' : 'o haz clic para escogerlo (.xlsx). Se detectan solos el formato, el mes y las áreas.'}
      </span>
      <input
        ref={input}
        type="file"
        accept=".xlsx"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </button>
  );
}

function MonthPreview({ m }: { m: EnterprisePreviewMonth }) {
  const [showCups, setShowCups] = useState(false);
  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{capital(m.period_label)}</h3>
        <div className="flex flex-wrap gap-1.5">
          {m.period_closed && <Badge tone="danger">Período cerrado</Badge>}
          {m.existing_records > 0 && !m.period_closed && <Badge tone="warning">Ya tiene {formatNumber(m.existing_records)} registros</Badge>}
          {m.sheets.some((s) => !s.full_month) && <Badge tone="warning">Mes incompleto</Badge>}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted">
        {m.sheets.length === 1 ? `Hoja «${m.sheets[0].sheet}»` : `${m.sheets.length} hojas: ${m.sheets.map((s) => s.sheet).join(', ')}`} ·{' '}
        {[...new Set(m.sheets.map((s) => s.format_label))].join(' y ')}
        {m.sheets[0]?.enterprise_user ? ` · generado por ${m.sheets[0].enterprise_user}` : ''}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="Áreas" value={m.areas || '—'} />
        <Stat label="Exámenes" value={formatNumber(m.exams)} />
        <Stat label="Pruebas" value={formatNumber(m.tests)} />
        <Stat label="Órdenes" value={orNone(m.orders, formatNumber)} />
        <Stat label="Precio paciente" value={orNone(m.patient_price, formatCOP)} />
      </div>
      {m.mismatches.length > 0 ? (
        <ul className="mt-3 space-y-1 rounded-lg bg-danger-50 p-3 text-sm text-danger-700" role="alert">
          <li className="font-semibold">La suma de los exámenes no cuadra con el «Total pruebas grupo» del informe:</li>
          {m.mismatches.map((w) => (
            <li key={w} className="flex gap-2">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {w}
            </li>
          ))}
        </ul>
      ) : (
        m.verified_totals > 0 && (
          <p className="mt-3 flex items-center gap-2 text-sm text-success-700">
            <ShieldCheck className="h-4 w-4" aria-hidden /> Los {formatNumber(m.verified_totals)} totales por área del informe cuadran con lo leído.
          </p>
        )
      )}
      {m.warnings.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-lg bg-warning-50 p-3 text-sm text-warning-700">
          {m.warnings.map((w) => (
            <li key={w} className="flex gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {w}
            </li>
          ))}
        </ul>
      )}
      {(m.new_areas.length > 0 || m.new_cups.length > 0) && (
        <div className="mt-3 text-sm text-slate-700">
          {m.new_areas.length > 0 && <p>Áreas nuevas que se crearán como sección: {m.new_areas.join(', ')}.</p>}
          {m.new_cups.length > 0 && (
            <p>
              {formatNumber(m.new_cups.length)} exámenes (CUPS) no están en el catálogo: se crean como «por revisar».{' '}
              <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => setShowCups((v) => !v)}>
                {showCups ? 'Ocultar' : 'Ver cuáles'}
              </button>
            </p>
          )}
          {showCups && (
            <ul className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-line text-xs">
              {m.new_cups.map((c) => (
                <li key={c.cups} className="flex gap-3 border-b border-slate-100 px-3 py-1 last:border-0">
                  <span className="font-mono">{c.cups}</span>
                  <span>{c.name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {m.top_exams.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-slate-700">Exámenes con más pruebas</summary>
          <div className="relative mt-2 overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="text-left">
                  <th className="px-2 py-1">CUPS</th>
                  <th className="px-2 py-1">Examen</th>
                  <th className="px-2 py-1">Área</th>
                  <th className="px-2 py-1 text-right">Pruebas</th>
                </tr>
              </thead>
              <tbody>
                {m.top_exams.map((e) => (
                  <tr key={`${e.cups}-${e.area}`} className="border-t border-slate-100">
                    <td className="px-2 py-1 font-mono">{e.cups}</td>
                    <td className="px-2 py-1">{e.name}</td>
                    <td className="px-2 py-1 text-muted">{e.area ?? '—'}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{formatNumber(e.tests)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

function ImportTab() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<EnterprisePreview | null>(null);
  const [replace, setReplace] = useState(false);
  const [acceptMismatch, setAcceptMismatch] = useState(false);
  const [result, setResult] = useState<EnterpriseImportResult | null>(null);
  // Hoja plana (ÁREA | CUPS | EXAMEN | CANTIDAD PRUEBAS): no trae fechas, el mes lo elige el usuario
  const [needsPeriod, setNeedsPeriod] = useState(false);
  const [flatPeriod, setFlatPeriod] = useState(() => shiftMonth(currentMonth(), -1));
  const [usedPeriod, setUsedPeriod] = useState<string | undefined>();

  const analyze = useMutation({
    mutationFn: ({ f, period }: { f: File; period?: string }) => enterpriseService.preview(f, period),
    onSuccess: ({ data }, { period }) => {
      setPreview(data);
      setReplace(false);
      setAcceptMismatch(false);
      setNeedsPeriod(false);
      setUsedPeriod(period);
    },
    onError: (e) => {
      setPreview(null);
      const msg = getErrorMessage(e, 'No se pudo leer el archivo');
      if (msg.includes('hoja plana')) setNeedsPeriod(true);
      else toast.error(msg);
    },
  });
  const save = useMutation({
    mutationFn: (f: File) => enterpriseService.import(f, { replace, acceptMismatch, period: usedPeriod }),
    onSuccess: ({ data }) => {
      setResult(data);
      setPreview(null);
      setFile(null);
      toast.success(`Estadística importada: ${formatNumber(data.tests)} pruebas`);
      qc.invalidateQueries({ queryKey: ['production'] });
      qc.invalidateQueries({ queryKey: ['enterprise'] });
      qc.invalidateQueries({ queryKey: ['periods'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const months = preview?.months ?? [];
  const closed = months.filter((m) => m.period_closed);
  const existing = months.filter((m) => m.existing_records > 0 && !m.period_closed);
  const mismatched = months.filter((m) => m.mismatches.length > 0);
  const blocked = !preview || closed.length > 0 || (existing.length > 0 && !replace) || (mismatched.length > 0 && !acceptMismatch);
  const tests = months.reduce((s, m) => s + m.tests, 0);

  return (
    <div className="space-y-5">
      <DropZone
        file={file}
        disabled={analyze.isPending || save.isPending}
        onFile={(f) => {
          setFile(f);
          setResult(null);
          setNeedsPeriod(false);
          analyze.mutate({ f });
        }}
      />
      {needsPeriod && file && (
        <div className="card flex flex-wrap items-end gap-3 p-4" role="status">
          <p className="w-full text-sm text-slate-700">
            «{file.name}» es una <strong>hoja plana</strong> (ÁREA, CUPS, EXAMEN, CANTIDAD PRUEBAS): no trae fechas, órdenes ni precio. Indica el mes al que
            corresponde. Si tienes el informe original de Enterprise, es mejor subir ese.
          </p>
          <MonthPicker label="Mes de la hoja" value={flatPeriod} onChange={setFlatPeriod} />
          <button type="button" className="btn-primary" disabled={analyze.isPending} onClick={() => analyze.mutate({ f: file, period: flatPeriod })}>
            Leer con este mes
          </button>
        </div>
      )}
      {analyze.isPending && <PageSkeleton label="Leyendo el informe…" />}

      {result && (
        <div className="rounded-xl border border-success-500/30 bg-success-50 p-5" role="status">
          <p className="flex items-center gap-2 font-semibold text-success-700">
            <CheckCircle2 className="h-5 w-5" aria-hidden /> Importación terminada
          </p>
          <ul className="mt-2 space-y-0.5 text-sm text-slate-700">
            {result.months.map((m) => (
              <li key={m.import_id}>
                {capital(m.period_label)}: {formatNumber(m.exams)} exámenes, {formatNumber(m.tests)} pruebas
                {m.replaced ? ' (reemplazó la importación anterior, que quedó anulada)' : ''}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {result.new_procedures.length > 0 && (
              <Link to="/produccion/cups?revisar=1" className="font-medium text-primary-700 hover:underline">
                Revisar {formatNumber(result.new_procedures.length)} exámenes nuevos
              </Link>
            )}
            <Link to="/produccion/portafolio" className="font-medium text-primary-700 hover:underline">
              Ver PORTAFOLIO
            </Link>
            <Link to="/produccion/plan-compras" className="font-medium text-primary-700 hover:underline">
              Ver plan de compras
            </Link>
          </div>
        </div>
      )}

      {preview && (
        <section className="card space-y-4 p-5" aria-labelledby="preview-title">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="preview-title" className="text-lg font-semibold text-ink">
              Vista previa: {months.length} {months.length === 1 ? 'mes' : 'meses'}, {formatNumber(tests)} pruebas
            </h2>
            {preview.other_sheets.length > 0 && (
              <p className="text-xs text-muted" title={preview.other_sheets.join(', ')}>
                {preview.other_sheets.length} hojas que no son de Enterprise se ignoran
              </p>
            )}
          </div>
          {preview.ignored_sheets.map((i) => (
            <p key={i.sheet} className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              <span className="font-medium text-ink">Hoja «{i.sheet}» ignorada.</span> {i.reason}
            </p>
          ))}
          {months.map((m) => (
            <MonthPreview key={m.period} m={m} />
          ))}
          {closed.length > 0 && (
            <p className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
              {closed.map((m) => capital(m.period_label)).join(', ')} {closed.length === 1 ? 'está cerrado' : 'están cerrados'}. Pide a un
              administrador que lo reabra, o exporta desde Enterprise solo los meses abiertos.
            </p>
          )}
          {existing.length > 0 && closed.length === 0 && (
            <label className="flex items-start gap-2 rounded-lg bg-warning-50 p-3 text-sm text-warning-700">
              <input type="checkbox" className="mt-0.5" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              {existing.map((m) => capital(m.period_label)).join(', ')} ya {existing.length === 1 ? 'tiene' : 'tienen'} producción importada. Marca
              esta casilla para reemplazarla; la importación anterior queda anulada en el historial.
            </label>
          )}
          {mismatched.length > 0 && (
            <label className="flex items-start gap-2 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
              <input type="checkbox" className="mt-0.5" checked={acceptMismatch} onChange={(e) => setAcceptMismatch(e.target.checked)} />
              Revisé el archivo y quiero importarlo aunque {mismatched.length === 1 ? 'un mes no cuadre' : 'algunos meses no cuadren'} con los totales del
              informe. El descuadre queda anotado en la importación.
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setPreview(null)}>
              Descartar
            </button>
            <button type="button" className="btn-primary" disabled={blocked || save.isPending} onClick={() => file && save.mutate(file)}>
              {save.isPending ? 'Importando…' : `Importar ${months.length === 1 ? capital(months[0].period_label) : `${months.length} meses`}`}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

function ImportDetailModal({ id, onClose }: { id: number | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const detail = useQuery({
    queryKey: ['enterprise', 'import', id],
    queryFn: async () => (await enterpriseService.detail(id!)).data,
    enabled: id != null,
  });
  const voidMut = useMutation({
    mutationFn: () => enterpriseService.void(id!, reason.trim()),
    onSuccess: () => {
      toast.success('Importación anulada');
      setVoiding(false);
      setReason('');
      qc.invalidateQueries({ queryKey: ['enterprise'] });
      qc.invalidateQueries({ queryKey: ['production'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const d = detail.data;
  const canVoid = permissions.production(user?.role) && d?.status === 'procesado';
  return (
    <Modal
      open={id != null}
      onClose={onClose}
      size="lg"
      busy={voidMut.isPending}
      title={d ? `Importación de ${d.period_label}` : 'Importación'}
      description={d ? `${d.file_name ?? ''} · ${d.format_label} · ${formatDateTime(d.import_date)} por ${d.imported_by ?? '—'}` : undefined}
      footer={
        voiding ? (
          <>
            <button type="button" className="btn-secondary" onClick={() => setVoiding(false)} disabled={voidMut.isPending}>
              Volver
            </button>
            <button type="button" className="btn-danger" disabled={reason.trim().length < 5 || voidMut.isPending} onClick={() => voidMut.mutate()}>
              {voidMut.isPending ? 'Anulando…' : 'Anular importación'}
            </button>
          </>
        ) : canVoid ? (
          <button type="button" className="btn-secondary text-danger-700" onClick={() => setVoiding(true)}>
            Anular
          </button>
        ) : undefined
      }
    >
      {!d ? (
        <PageSkeleton label="Cargando la importación…" />
      ) : voiding ? (
        <label className="block text-sm">
          <span className="font-medium text-ink">Motivo de la anulación</span>
          <textarea className="input mt-1 min-h-24" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus />
          <span className="mt-1 block text-xs text-muted">
            La importación no se borra: queda en el historial y deja de contar en producción, PORTAFOLIO y plan de compras.
          </span>
        </label>
      ) : (
        <div className="space-y-3">
          {d.status === 'anulado' && (
            <p className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
              Anulada el {formatDateTime(d.voided_at)} por {d.voided_by ?? '—'}: {d.void_reason}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Exámenes" value={formatNumber(d.exams)} />
            <Stat label="Pruebas" value={formatNumber(d.tests)} />
            <Stat label="Órdenes" value={orNone(d.orders, formatNumber)} />
            <Stat label="Período" value={d.start_date ? `${formatDate(d.start_date)}–${formatDate(d.end_date)}` : '—'} />
          </div>
          {d.notes && <p className="text-xs text-warning-700">{d.notes}</p>}
          <div className="relative max-h-80 overflow-auto rounded-lg border border-line">
            <table className="min-w-full text-xs">
              <thead className="sticky top-0 bg-white">
                <tr className="text-left">
                  <th className="px-2 py-1.5">CUPS</th>
                  <th className="px-2 py-1.5">Examen</th>
                  <th className="px-2 py-1.5">Sección</th>
                  <th className="px-2 py-1.5 text-right">Pruebas</th>
                </tr>
              </thead>
              <tbody>
                {d.records.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="px-2 py-1 font-mono">{r.cups}</td>
                    <td className="px-2 py-1">
                      {r.name} {r.needs_review && <Badge tone="warning">Por revisar</Badge>}
                    </td>
                    <td className="px-2 py-1 text-muted">{r.section ?? '—'}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{formatNumber(r.tests)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}

function HistoryTab() {
  const [status, setStatus] = useState<'' | 'procesado' | 'anulado'>('');
  const [year, setYear] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const list = useQuery({
    queryKey: ['enterprise', 'imports', status, year],
    queryFn: async () => (await enterpriseService.imports({ status: status || undefined, year: year ? Number(year) : undefined })).data,
  });
  const thisYear = new Date().getFullYear();
  const columns: Column<EnterpriseImport>[] = [
    { key: 'date', header: 'Fecha', sortValue: (r) => r.import_date, render: (r) => <span className="text-xs">{formatDateTime(r.import_date)}</span> },
    { key: 'period', header: 'Período', sortValue: (r) => r.period, render: (r) => capital(r.period_label) },
    { key: 'format', header: 'Formato', hideOnMobile: true, render: (r) => r.format_label },
    { key: 'sheets', header: 'Hojas', align: 'right', hideOnMobile: true, render: (r) => r.sheets.length },
    { key: 'exams', header: 'Exámenes', align: 'right', sortValue: (r) => r.exams, render: (r) => <span className="tabular-nums">{formatNumber(r.exams)}</span> },
    { key: 'tests', header: 'Pruebas', align: 'right', sortValue: (r) => r.tests, render: (r) => <span className="tabular-nums">{formatNumber(r.tests)}</span> },
    { key: 'by', header: 'Importó', hideOnMobile: true, render: (r) => r.imported_by ?? '—' },
    {
      key: 'status',
      header: 'Estado',
      render: (r) => (r.status === 'anulado' ? <Badge tone="danger">Anulada</Badge> : <Badge tone="success">Procesada</Badge>),
    },
  ];
  return (
    <>
      <DataTable
        data={list.data}
        columns={columns}
        rowKey={(r) => r.id}
        loading={list.isLoading}
        onRowClick={(r) => setOpen(r.id)}
        rowClassName={(r) => (r.status === 'anulado' ? 'opacity-60' : undefined)}
        emptyMessage="Aún no se ha importado ningún informe de Enterprise"
        searchText={(r) => `${r.period_label} ${r.file_name ?? ''} ${r.imported_by ?? ''}`}
        toolbar={
          <div className="flex flex-wrap gap-2">
            <select className="input w-auto" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Año">
              <option value="">Todos los años</option>
              {[thisYear, thisYear - 1, thisYear - 2].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Estado">
              <option value="">Todos los estados</option>
              <option value="procesado">Procesadas</option>
              <option value="anulado">Anuladas</option>
            </select>
          </div>
        }
      />
      <ImportDetailModal id={open} onClose={() => setOpen(null)} />
    </>
  );
}

/** Importa los informes de estadística de Enterprise (Elizabeth) y muestra el historial. */
export default function EnterpriseImportPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const canImport = permissions.importEnterprise(user?.role);
  const tab = !canImport || params.get('tab') === 'historial' ? 'historial' : 'importar';
  const tabs = [
    ...(canImport ? [{ key: 'importar', label: 'Importar informe' }] : []),
    { key: 'historial', label: 'Historial de importaciones' },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Estadísticas de Enterprise"
        description="Sube el .xlsx que exportas de Enterprise (por área o por laboratorio). RehabLab suma las hojas de cada mes y alimenta la producción, el PORTAFOLIO y el plan de compras."
      />
      <div role="tablist" aria-label="Secciones" className="flex gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            onClick={() => setParams(t.key === 'historial' ? { tab: 'historial' } : {})}
            className={clsx(
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
              tab === t.key ? 'border-accent text-primary-700' : 'border-transparent text-slate-600 hover:text-ink',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'importar' ? <ImportTab /> : <HistoryTab />}
    </div>
  );
}
