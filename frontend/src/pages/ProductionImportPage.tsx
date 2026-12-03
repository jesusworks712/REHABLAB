import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, FileUp, Upload } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import MonthPicker, { currentMonth, shiftMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { formatCOP, formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { productionService } from '@/services/labApi';
import type { ProductionImportRow, ProductionPreview } from '@/types';

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg bg-slate-50 px-4 py-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-lg font-semibold tabular-nums text-slate-900">{value}</p>
    </div>
  );
}

/** Importa la producción del mes desde el Cubo de Enterprise (Excel o CSV) con vista previa. */
export default function ProductionImportPage() {
  const qc = useQueryClient();
  const [month, setMonth] = useState(shiftMonth(currentMonth(), -1));
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ProductionPreview | null>(null);
  const [replace, setReplace] = useState(false);
  const [year, m] = splitMonth(month);

  const imports = useQuery({ queryKey: ['production', 'imports'], queryFn: async () => (await productionService.imports()).data });

  const analyze = useMutation({
    mutationFn: (f: File) => productionService.preview(f, year, m),
    onSuccess: ({ data }) => {
      setPreview(data);
      setReplace(false);
    },
    onError: (e) => toast.error(getErrorMessage(e, 'No se pudo leer el archivo')),
  });
  const save = useMutation({
    mutationFn: (f: File) => productionService.import(f, year, m, replace),
    onSuccess: ({ data }) => {
      toast.success(`Producción importada: ${formatNumber(data.tests)} pruebas en ${formatNumber(data.records)} registros`);
      setPreview(null);
      setFile(null);
      qc.invalidateQueries({ queryKey: ['production'] });
      qc.invalidateQueries({ queryKey: ['periods'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const template = async () => {
    try {
      await productionService.template();
    } catch (e) {
      toast.error(await blobErrorMessage(e, 'No se pudo descargar la plantilla'));
    }
  };

  const importColumns: Column<ProductionImportRow>[] = [
    { key: 'period', header: 'Período', sortValue: (r) => r.period, render: (r) => r.period_label },
    { key: 'file', header: 'Archivo', render: (r) => <span className="text-xs">{r.file_name ?? '—'}</span> },
    { key: 'records', header: 'Registros', align: 'right', render: (r) => <span className="tabular-nums">{formatNumber(r.total_records)}</span> },
    {
      key: 'unmatched',
      header: 'Sin validar',
      align: 'right',
      render: (r) => (r.unmatched_records ? <Badge tone="warning">{formatNumber(r.unmatched_records)}</Badge> : <span className="tabular-nums">0</span>),
    },
    { key: 'by', header: 'Importó', hideOnMobile: true, render: (r) => r.imported_by ?? '—' },
    { key: 'date', header: 'Fecha', sortValue: (r) => r.import_date, render: (r) => <span className="text-xs">{formatDateTime(r.import_date)}</span> },
  ];

  const p = preview;
  const blocked = !!p && (p.period_closed || p.missing_columns.length > 0 || p.to_import === 0 || (p.existing_records > 0 && !replace));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Importar producción"
        description="Exporta del Cubo de Enterprise las pruebas del mes (código CUPS, cantidad, cliente/EPS, fecha) y súbelas aquí. Se revisa antes de guardar."
        actions={
          <button type="button" className="btn-secondary" onClick={template}>
            <Download className="h-4 w-4" aria-hidden /> Plantilla
          </button>
        }
      />

      <div className="card flex flex-wrap items-end gap-3 p-5">
        <MonthPicker label="Mes de la producción" value={month} onChange={(v) => { setMonth(v); setPreview(null); }} max={currentMonth()} />
        <label className="btn-secondary cursor-pointer">
          <FileUp className="h-4 w-4" aria-hidden />
          {file ? file.name : 'Escoger archivo (.xlsx o .csv)'}
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            className="sr-only"
            onChange={(e) => {
              setPreview(null);
              setFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
        </label>
        <button type="button" className="btn-primary" disabled={!file || analyze.isPending} onClick={() => file && analyze.mutate(file)}>
          <Upload className="h-4 w-4" aria-hidden /> {analyze.isPending ? 'Revisando…' : 'Vista previa'}
        </button>
      </div>

      {p && (
        <div className="card space-y-5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">Vista previa · {p.period_label}</h2>
            {p.period_closed && <Badge tone="danger">Período cerrado: no se puede importar</Badge>}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Stat label="Filas leídas" value={formatNumber(p.rows_read)} />
            <Stat label="Registros a importar" value={formatNumber(p.to_import)} />
            <Stat label="Pruebas" value={formatNumber(p.total_tests)} />
            <Stat label="Pruebas con CUPS conocido" value={formatNumber(p.matched_tests)} />
            <Stat label="Valor facturado" value={formatCOP(p.billed_value)} />
          </div>

          {p.missing_columns.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Faltan columnas obligatorias: {p.missing_columns.join(', ')}. Revisa los encabezados o usa la plantilla.
            </p>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-700">Columnas reconocidas</h3>
              <ul className="space-y-1 text-sm">
                {p.mapping.map((c) => (
                  <li key={c.field}>
                    <span className="text-slate-500">{c.field}:</span> {c.column}
                  </li>
                ))}
              </ul>
              {p.excluded.length > 0 && (
                <>
                  <h3 className="mb-2 mt-4 text-sm font-semibold text-slate-700">Filas excluidas</h3>
                  <ul className="space-y-1 text-sm">
                    {p.excluded.map((x) => (
                      <li key={x.reason}>
                        {x.reason}: <strong className="tabular-nums">{formatNumber(x.count)}</strong>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <div className="space-y-4">
              {p.unmatched_cups.length > 0 && (
                <div>
                  <h3 className="mb-1 text-sm font-semibold text-warning-700">CUPS que no están en Procedimientos ({p.unmatched_cups.length})</h3>
                  <p className="mb-2 text-xs text-slate-500">Se importan como «Pendiente de validar»: no entran a la estadística hasta crear el procedimiento.</p>
                  <ul className="max-h-40 overflow-y-auto text-sm">
                    {p.unmatched_cups.map((c) => (
                      <li key={c.cups_code} className="flex justify-between border-b border-slate-100 py-0.5">
                        <span className="font-mono">{c.cups_code}</span>
                        <span className="tabular-nums">{formatNumber(c.quantity)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {p.unmatched_clients.length > 0 && (
                <div>
                  <h3 className="mb-1 text-sm font-semibold text-warning-700">Clientes sin contrato ({p.unmatched_clients.length})</h3>
                  <ul className="max-h-40 overflow-y-auto text-sm">
                    {p.unmatched_clients.map((c) => (
                      <li key={c.name} className="flex justify-between border-b border-slate-100 py-0.5">
                        <span>{c.name}</span>
                        <span className="tabular-nums">{formatNumber(c.quantity)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {p.sample.length > 0 && (
            <div className="relative overflow-x-auto">
              <h3 className="mb-2 text-sm font-semibold text-slate-700">Primeras filas</h3>
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-2 py-1.5">CUPS</th>
                    <th className="px-2 py-1.5">Prueba</th>
                    <th className="px-2 py-1.5">Cliente / contrato</th>
                    <th className="px-2 py-1.5 text-right">Cant.</th>
                    <th className="px-2 py-1.5 text-right">Valor unit.</th>
                    <th className="px-2 py-1.5">Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  {p.sample.map((s, i) => (
                    <tr key={i} className="border-b border-slate-100">
                      <td className="px-2 py-1 font-mono">{s.cups_code}</td>
                      <td className="px-2 py-1">
                        {s.procedure_name ?? s.test_name ?? '—'} {!s.procedure_name && <Badge tone="warning">Pendiente de validar</Badge>}
                      </td>
                      <td className="px-2 py-1">{s.contract_name ?? s.contract ?? '—'}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{formatNumber(s.quantity)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{s.unit_price != null ? formatCOP(s.unit_price) : '—'}</td>
                      <td className="px-2 py-1">{formatDate(s.performed_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {p.existing_records > 0 && !p.period_closed && (
            <label className="flex items-start gap-2 rounded-lg bg-warning-50 p-3 text-sm text-warning-700">
              <input type="checkbox" className="mt-0.5" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              {p.period_label} ya tiene {formatNumber(p.existing_records)} registros importados. Marca esta casilla para reemplazarlos por los de este archivo.
            </label>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setPreview(null)}>
              Descartar
            </button>
            <button type="button" className="btn-primary" disabled={blocked || save.isPending} onClick={() => file && save.mutate(file)}>
              {save.isPending ? 'Importando…' : `Importar ${formatNumber(p.to_import)} registros`}
            </button>
          </div>
        </div>
      )}

      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900">Importaciones anteriores</h2>
          <Link to="/produccion/resumen" className="text-sm text-primary-700 hover:underline">
            Ver resumen de producción
          </Link>
        </div>
        <DataTable data={imports.data} columns={importColumns} rowKey={(r) => r.id} loading={imports.isLoading} emptyMessage="Aún no se ha importado producción" />
      </div>
    </div>
  );
}
