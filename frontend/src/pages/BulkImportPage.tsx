import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Download, FileUp, Upload } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { bulkService } from '@/services/labApi';
import type { BulkResult, BulkRow, BulkType } from '@/types';

const TYPES: { value: BulkType; label: string; help: string }[] = [
  { value: 'products', label: 'Productos', help: 'Catálogo de reactivos e insumos. No se duplican: si el nombre o el código ya existe, la fila se omite.' },
  { value: 'procedures', label: 'Procedimientos', help: 'Exámenes por código CUPS. Si el CUPS ya existe, la fila se omite.' },
  { value: 'recipes', label: 'Recetas', help: 'Qué insumo y cuánto consume cada examen (CUPS + producto + cantidad).' },
  { value: 'lots', label: 'Stock inicial', help: 'Un lote por fila con su saldo contado, vencimiento, costo unitario y bodega. Los productos deben existir. Un lote ya registrado se omite.' },
];

const ROW_STATUS: Record<BulkRow['status'], { label: string; tone: BadgeTone }> = {
  nuevo: { label: 'Nuevo', tone: 'success' },
  existe: { label: 'Ya existe (se omite)', tone: 'neutral' },
  error: { label: 'Error', tone: 'danger' },
};

export default function BulkImportPage() {
  const qc = useQueryClient();
  const [type, setType] = useState<BulkType>('products');
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);

  const reset = () => {
    setFile(null);
    setResult(null);
  };

  const analyze = useMutation({
    mutationFn: (f: File) => bulkService.upload(type, f, false),
    onSuccess: ({ data }) => setResult(data),
    onError: (e) => toast.error(getErrorMessage(e, 'No se pudo leer el archivo')),
  });
  const confirm = useMutation({
    mutationFn: (f: File) => bulkService.upload(type, f, true),
    onSuccess: ({ data }) => {
      toast.success(`Se crearon ${data.created ?? 0} registros`);
      setResult(data);
      setFile(null);
      for (const key of [['products'], ['procedures'], ['lots'], ['inventory'], ['alerts']]) qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const downloadTemplate = async () => {
    try {
      await bulkService.template(type);
    } catch (e) {
      toast.error(await blobErrorMessage(e, 'No se pudo descargar la plantilla'));
    }
  };

  const columns: Column<BulkRow>[] = [
    { key: 'row', header: 'Fila', align: 'right', sortValue: (r) => r.row, render: (r) => <span className="tabular-nums">{r.row}</span> },
    { key: 'label', header: 'Registro', sortValue: (r) => r.label, render: (r) => r.label },
    { key: 'status', header: 'Resultado', sortValue: (r) => r.status, render: (r) => <Badge tone={ROW_STATUS[r.status].tone}>{ROW_STATUS[r.status].label}</Badge> },
    { key: 'msg', header: 'Detalle', render: (r) => <span className="text-xs text-slate-600">{r.message ?? ''}</span> },
  ];

  const current = TYPES.find((t) => t.value === type)!;
  const created = result?.created != null;

  return (
    <div className="space-y-6">
      <PageHeader title="Carga masiva" description="Importa catálogos desde Excel. Primero se revisa el archivo; nada se guarda hasta que confirmes." />

      <div className="flex flex-wrap gap-2" role="tablist">
        {TYPES.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={type === t.value}
            onClick={() => {
              setType(t.value);
              reset();
            }}
            className={clsx('rounded-lg px-4 py-2 text-sm font-medium', type === t.value ? 'bg-primary-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50')}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="card space-y-4 p-5">
        <p className="text-sm text-slate-600">{current.help}</p>
        <div className="flex flex-wrap items-end gap-3">
          <button type="button" className="btn-secondary" onClick={downloadTemplate}>
            <Download className="h-4 w-4" aria-hidden /> Descargar plantilla
          </button>
          <label className="btn-secondary cursor-pointer">
            <FileUp className="h-4 w-4" aria-hidden />
            {file ? file.name : 'Escoger archivo (.xlsx o .csv)'}
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="sr-only"
              onChange={(e) => {
                setResult(null);
                setFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
          </label>
          <button type="button" className="btn-primary" disabled={!file || analyze.isPending} onClick={() => file && analyze.mutate(file)}>
            <Upload className="h-4 w-4" aria-hidden /> {analyze.isPending ? 'Revisando…' : 'Revisar archivo'}
          </button>
        </div>
      </div>

      {result && (
        <div className="card space-y-4 p-5">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>
              <strong className="tabular-nums">{result.summary.total}</strong> filas
            </span>
            <Badge tone="success">{result.summary.new} nuevas</Badge>
            <Badge tone="neutral">{result.summary.existing} ya existen</Badge>
            <Badge tone={result.summary.errors ? 'danger' : 'neutral'}>{result.summary.errors} con error</Badge>
            {created && <Badge tone="success">Creados: {result.created}</Badge>}
            {!created && (
              <button
                type="button"
                className="btn-primary ml-auto"
                disabled={!file || result.summary.new === 0 || confirm.isPending}
                onClick={() => file && confirm.mutate(file)}
              >
                {confirm.isPending ? 'Importando…' : `Importar ${result.summary.new} nuevas`}
              </button>
            )}
          </div>
          {!created && result.summary.errors > 0 && (
            <p className="text-sm text-warning-700">Las filas con error no se importan. Corrige el archivo y vuelve a revisarlo si las necesitas.</p>
          )}
          <DataTable data={result.rows} columns={columns} rowKey={(r) => r.row} pageSize={50} searchText={(r) => `${r.label} ${r.message ?? ''}`} />
        </div>
      )}
    </div>
  );
}
