import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download, FileText, Loader2, Send, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import MonthPicker, { currentMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatNumber, formatDateTime } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { invoiceService, noticeService } from '@/services/bodegaApi';
import { kardexService } from '@/services/labApi';
import type { Bacteriologist, KardexReconRow } from '@/types';

const STATUS: Record<KardexReconRow['status'], { label: string; tone: BadgeTone }> = {
  coincide: { label: 'Coincide', tone: 'success' },
  diferencia: { label: 'Diferencia', tone: 'warning' },
  sin_kardex: { label: 'Sin Kardex', tone: 'neutral' },
};

function SendInvoiceModal({ bact, onClose }: { bact: Bacteriologist; onClose: () => void }) {
  const invoices = useQuery({
    queryKey: ['invoices-recent'],
    queryFn: async () => (await invoiceService.list()).data,
  });
  const [selected, setSelected] = useState<number | null>(null);
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!selected) return;
    setSending(true);
    try {
      await noticeService.sendInvoice(selected, bact.id);
      toast.success(`Factura enviada a ${bact.full_name}`);
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const list = invoices.data ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-slate-900">Enviar factura a {bact.full_name}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <p className="mb-3 text-sm text-slate-600">
          Selecciona la factura para que {bact.full_name} registre el ingreso en su Kardex.
        </p>
        {invoices.isLoading && <p className="text-sm text-slate-500">Cargando facturas…</p>}
        {!list.length && !invoices.isLoading && (
          <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500">No hay facturas subidas. Sube una desde el módulo de Facturas.</p>
        )}
        <ul className="max-h-60 space-y-1 overflow-y-auto">
          {list.map((inv) => (
            <li key={inv.id}>
              <button
                type="button"
                onClick={() => setSelected(inv.id)}
                className={`w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  selected === inv.id ? 'bg-primary-50 ring-2 ring-primary-400' : 'hover:bg-slate-50'
                }`}
              >
                <span className="font-medium text-slate-900">
                  <FileText className="mr-1 inline h-3.5 w-3.5 text-slate-400" aria-hidden />
                  {inv.invoice_number || inv.file_name}
                </span>
                {inv.order_number && <span className="ml-2 text-xs text-slate-500">· {inv.order_number}</span>}
                <span className="block text-xs text-slate-400">{formatDateTime(inv.uploaded_at)} · {inv.uploaded_by}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn-primary" disabled={!selected || sending} onClick={send}>
            {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
            Enviar
          </button>
        </div>
      </div>
    </div>
  );
}

/** Resumen para coordinación: bacteriólogos y Kardex del mes contra las salidas del sistema. */
export default function KardexOverviewPage() {
  const { user } = useAuth();
  const [month, setMonth] = useState(currentMonth());
  const [year, m] = splitMonth(month);
  const [sendTo, setSendTo] = useState<Bacteriologist | null>(null);
  const [downloadingCondensado, setDownloadingCondensado] = useState(false);
  const canSendInvoice = permissions.uploadInvoices(user?.role);

  const handleDownloadCondensado = async () => {
    setDownloadingCondensado(true);
    try {
      await kardexService.exportExcelCondensado(year, m);
    } catch {
      toast.error('No se pudo descargar el Kardex Condensado');
    } finally {
      setDownloadingCondensado(false);
    }
  };
  const bacts = useQuery({ queryKey: ['kardex', 'bacteriologists'], queryFn: async () => (await kardexService.bacteriologists()).data });
  const recon = useQuery({
    queryKey: ['kardex', 'recon', month],
    queryFn: async () => (await kardexService.reconciliation(year, m)).data,
  });

  const columns: Column<KardexReconRow>[] = [
    {
      key: 'product',
      header: 'Producto',
      sortValue: (r) => r.product_name,
      render: (r) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{r.product_name}</p>
          <p className="text-xs text-slate-500">{[r.section, r.unit].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    { key: 'ing', header: 'Ingresos Kardex', align: 'right', render: (r) => <span className="tabular-nums">{formatNumber(r.kardex_ingreso)}</span> },
    { key: 'sal', header: 'Salidas Kardex', align: 'right', sortValue: (r) => r.kardex_salida, render: (r) => <span className="tabular-nums">{formatNumber(r.kardex_salida)}</span> },
    { key: 'sys', header: 'Salidas del sistema', align: 'right', sortValue: (r) => r.system_salidas, render: (r) => <span className="tabular-nums">{formatNumber(r.system_salidas)}</span> },
    {
      key: 'diff',
      header: 'Diferencia',
      align: 'right',
      sortValue: (r) => Math.abs(r.difference),
      render: (r) => <span className={r.difference ? 'font-semibold tabular-nums text-warning-700' : 'tabular-nums'}>{formatNumber(r.difference)}</span>,
    },
    { key: 'status', header: 'Estado', sortValue: (r) => r.status, render: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
    {
      key: 'by',
      header: 'Por bacteriólogo',
      hideOnMobile: true,
      render: (r) => (
        <ul className="space-y-0.5 text-xs text-slate-600">
          {r.by_user.map((u) => (
            <li key={u.user_id}>
              {u.full_name}: −{formatNumber(u.salida)}
              {u.ingreso ? ` / +${formatNumber(u.ingreso)}` : ''}
            </li>
          ))}
        </ul>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Kardex por bacteriólogo"
        description="Supervisión del Kardex personal y comparación con las salidas registradas en el sistema."
        actions={
          <button
            type="button"
            className="btn-secondary flex items-center gap-2"
            onClick={handleDownloadCondensado}
            disabled={downloadingCondensado}
            title="Kardex Condensado por sección (para contabilidad)"
          >
            {downloadingCondensado
              ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              : <Download className="h-4 w-4" aria-hidden />}
            Kardex Condensado
          </button>
        }
      />
      <MonthPicker value={month} onChange={setMonth} max={currentMonth()} />

      <div className="card p-4">
        <h2 className="mb-3 font-semibold text-slate-900">Bacteriólogos</h2>
        {bacts.isLoading && <p className="text-sm text-slate-500">Cargando…</p>}
        {bacts.data && !bacts.data.length && <p className="text-sm text-slate-500">No hay usuarios con rol bacteriólogo. Créalos en Administración › Usuarios.</p>}
        <ul className="divide-y divide-slate-100">
          {(bacts.data ?? []).map((b) => (
            <li key={b.id} className="flex items-center gap-2 px-2 py-2.5 hover:bg-slate-50">
              <Link to={`/kardex?usuario=${b.id}`} className="flex flex-1 items-center gap-3">
                <div className="flex-1">
                  <p className="font-medium text-slate-900">
                    {b.full_name} {!b.is_active && <Badge tone="neutral">Inactivo</Badge>}
                  </p>
                  <p className="text-xs text-slate-500">{b.sections.map((s) => s.name).join(', ') || 'Sin secciones asignadas'}</p>
                </div>
                <span className="text-sm text-primary-700">Ver Kardex</span>
                <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden />
              </Link>
              {canSendInvoice && b.is_active && (
                <button
                  type="button"
                  className="btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-xs"
                  onClick={() => setSendTo(b)}
                  title={`Enviar factura a ${b.full_name}`}
                >
                  <Send className="h-3.5 w-3.5" aria-hidden /> Enviar factura
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="card p-4">
        <div className="mb-3">
          <h2 className="font-semibold text-slate-900">Kardex vs. sistema · {recon.data?.label ?? ''}</h2>
          {recon.data && (
            <p className="text-sm text-slate-500">
              {recon.data.summary.products} productos · {recon.data.summary.with_difference} con diferencia · {recon.data.summary.without_kardex} sin Kardex. {recon.data.note}
            </p>
          )}
        </div>
        {recon.isError && <p className="text-sm text-danger-700">{getErrorMessage(recon.error)}</p>}
        <DataTable
          data={recon.data?.rows}
          columns={columns}
          rowKey={(r) => r.product_id}
          loading={recon.isLoading}
          emptyMessage="Sin consumos ni registros de Kardex este mes"
          searchText={(r) => `${r.product_name} ${r.section ?? ''}`}
        />
      </div>
      {sendTo && <SendInvoiceModal bact={sendTo} onClose={() => setSendTo(null)} />}
    </div>
  );
}
