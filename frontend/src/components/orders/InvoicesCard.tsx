import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Upload } from 'lucide-react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import { formatDateTime } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { invoiceService } from '@/services/bodegaApi';
import type { PurchaseInvoice } from '@/types';

const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';
const peso = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Facturas o remisiones que sube la bodega (Jair) para contabilidad y Elizabeth. Con `orderId`, las del pedido. */
export default function InvoicesCard({ orderId, title = 'Facturas' }: { orderId?: number; title?: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const puedeSubir = permissions.uploadInvoices(user?.role);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [numero, setNumero] = useState('');
  const [nota, setNota] = useState('');
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const list = useQuery({
    queryKey: ['invoices', orderId ?? 'all'],
    queryFn: async () => (await invoiceService.list(orderId)).data,
  });
  const upload = useMutation({
    mutationFn: invoiceService.upload,
    onSuccess: () => {
      toast.success('Factura guardada; Elizabeth y coordinación reciben el aviso');
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['notices'] });
      setOpen(false);
    },
    onError: (e) => setError(getErrorMessage(e)),
  });
  const download = async (inv: PurchaseInvoice) => {
    try {
      await invoiceService.download(inv);
    } catch (e) {
      toast.error(getErrorMessage(e, 'No se pudo descargar'));
    }
  };

  const abrir = () => {
    setFile(null);
    setNumero('');
    setNota('');
    setError(null);
    setOpen(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!file) return setError('Escoge el PDF o la foto de la factura');
    if (file.size > 10 * 1024 * 1024) return setError('El archivo pesa más de 10 MB');
    upload.mutate({ file, order_id: orderId ?? null, invoice_number: emptyToNull(numero), notes: emptyToNull(nota) });
  };

  const rows = list.data ?? [];
  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {puedeSubir && (
          <button type="button" className="btn-secondary" onClick={abrir}>
            <Upload className="h-4 w-4" aria-hidden /> Subir factura
          </button>
        )}
      </header>
      {list.isLoading ? (
        <div className="p-4">
          <SkeletonRows columns={3} rows={2} />
        </div>
      ) : rows.length === 0 ? (
        <p className="px-5 py-4 text-sm text-slate-500">
          {puedeSubir ? 'Aún no hay facturas. Sube el PDF o una foto con una nota para Elizabeth.' : 'Aún no hay facturas.'}
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {rows.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5">
              <FileText className="h-4 w-4 text-slate-400" aria-hidden />
              <span className="font-medium text-slate-900">{f.invoice_number ?? f.file_name}</span>
              {!orderId && f.order_number && <span className="font-mono text-xs text-slate-600">{f.order_number}</span>}
              {!orderId && f.supplier && <span className="text-slate-600">{f.supplier}</span>}
              <span className="text-xs text-slate-500">
                {f.uploaded_by} · {formatDateTime(f.uploaded_at)} · {peso(f.size_bytes)}
              </span>
              {f.notes && <span className="w-full text-xs text-slate-600 sm:w-auto">«{f.notes}»</span>}
              <button type="button" className="btn-ghost ml-auto px-2" onClick={() => download(f)} aria-label={`Descargar ${f.file_name}`}>
                <Download className="h-4 w-4" aria-hidden /> Descargar
              </button>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Subir factura"
        description="PDF o foto (JPG, PNG), hasta 10 MB. Queda guardada en el sistema y les llega un aviso a Elizabeth y a coordinación."
        busy={upload.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Cancelar
            </button>
            <button type="submit" form="invoice-form" className="btn-primary" disabled={upload.isPending}>
              Subir
            </button>
          </>
        }
      >
        <form id="invoice-form" onSubmit={submit} className="space-y-4">
          <div>
            <label htmlFor="invoice-file" className="mb-1 block text-sm font-medium text-slate-700">
              Archivo <span className="text-danger-600">*</span>
            </label>
            <input
              id="invoice-file"
              ref={input}
              type="file"
              accept={ACCEPT}
              capture="environment"
              className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary-50 file:px-3 file:py-2 file:text-primary-700"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <FormField label="Número de factura" value={numero} onChange={setNumero} placeholder="Ej.: FE-12345" />
          <FormField label="Nota" multiline rows={2} value={nota} onChange={setNota} hint="Por ejemplo: llegó completa; falta una caja; copia para contabilidad" />
          {error && (
            <p role="alert" className="text-sm text-danger-700">
              {error}
            </p>
          )}
        </form>
      </Modal>
    </section>
  );
}
