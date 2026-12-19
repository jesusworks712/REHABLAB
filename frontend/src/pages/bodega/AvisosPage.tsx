import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, BellRing, Check, Download, FileText, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import clsx from 'clsx';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import Combobox from '@/components/ui/Combobox';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { blobErrorMessage, getErrorMessage } from '@/lib/errors';
import { emptyToNull } from '@/lib/forms';
import { formatDateTime, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { invoiceService, noticeService } from '@/services/bodegaApi';
import { purchaseOrderService } from '@/services/api';
import { productService } from '@/services/api';
import { kardexService } from '@/services/labApi';
import type { NoticeInput, SupplyNotice } from '@/types';

const KIND: Record<SupplyNotice['kind'], { label: string; tone: BadgeTone }> = {
  por_agotarse: { label: 'Se está acabando', tone: 'warning' },
  faltante: { label: 'Hace falta pedir', tone: 'danger' },
  factura: { label: 'Factura recibida', tone: 'info' },
  factura_bacteriologo: { label: 'Llegaron reactivos', tone: 'success' },
  pedido_aprobacion: { label: 'Pedido por aprobar', tone: 'info' },
  otro: { label: 'Aviso', tone: 'neutral' },
};
const DESTINO: Record<string, string> = {
  auxiliar: 'bodega',
  coordinador: 'coordinación',
  estadistica: 'estadística',
  bacteriologo: 'bacteriólogo',
};

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['notices'] });
}

// ------------------------------------------------------------------ Nuevo aviso
function NuevoAvisoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const refresh = useRefresh();
  const esBact = user?.role === 'bacteriologo';
  const tipos: NoticeInput['kind'][] = [
    ...(permissions.noticeRunningOut(user?.role) ? (['por_agotarse'] as const) : []),
    ...(permissions.noticeMissing(user?.role) ? (['faltante'] as const) : []),
  ];
  const [kind, setKind] = useState<NoticeInput['kind']>(tipos[0] ?? 'por_agotarse');
  const [product, setProduct] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setKind(tipos[0] ?? 'por_agotarse');
      setProduct(null);
      setMessage('');
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // El bacteriólogo solo ve los productos de sus secciones (no tiene acceso al catálogo)
  const products = useQuery({
    queryKey: ['notices', 'products', esBact],
    queryFn: async () =>
      esBact
        ? (await kardexService.products()).data.map((p) => ({ value: p.id, label: p.name, detail: p.section ?? undefined }))
        : (await productService.list({ per_page: 200 })).data.data.map((p) => ({
            value: p.id,
            label: p.name,
            detail: `útil ${formatNumber(p.useful_stock)} ${p.unit?.abbreviation ?? ''}`,
          })),
    enabled: open,
    staleTime: 60_000,
  });

  const create = useMutation({
    mutationFn: noticeService.create,
    onSuccess: () => {
      toast.success(kind === 'por_agotarse' ? 'Aviso enviado a la bodega' : 'Aviso enviado a coordinación y estadística');
      refresh();
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (message.trim().length < 3) return setError('Escribe el aviso (por ejemplo, cuánto queda)');
    create.mutate({ kind, product_id: product, message: message.trim() });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nuevo aviso"
      description={
        kind === 'por_agotarse'
          ? 'Le llega a la bodega (Jair). No pide ni entrega nada por sí solo: es para que la bodega se entere a tiempo.'
          : 'Les llega a la Dra. Pilar y a Elizabeth como aviso importante, para tenerlo en el pedido.'
      }
      busy={create.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="notice-form" className="btn-primary" disabled={create.isPending}>
            Enviar aviso
          </button>
        </>
      }
    >
      <form id="notice-form" onSubmit={submit} className="space-y-4">
        {tipos.length > 1 && (
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-slate-700">Tipo de aviso</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {tipos.map((t) => (
                <label key={t} className="inline-flex items-center gap-2">
                  <input type="radio" name="kind" checked={kind === t} onChange={() => setKind(t)} />
                  {t === 'por_agotarse' ? 'Se está acabando (a la bodega)' : 'Hace falta pedir (a coordinación y estadística)'}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Combobox
          label="Producto"
          value={product}
          onChange={setProduct}
          placeholder={products.isLoading ? 'Cargando…' : 'Busca el reactivo o insumo (opcional)'}
          options={products.data ?? []}
        />
        <FormField
          label="Aviso"
          required
          multiline
          rows={3}
          value={message}
          onChange={setMessage}
          hint={kind === 'por_agotarse' ? 'Por ejemplo: queda una caja de TSH, alcanza para 3 días' : 'Por ejemplo: no hay TSH en bodega; pedir 5 cajas'}
        />
        {error && (
          <p role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

const ORDER_STATUS_INFO: Record<string, { label: string; cls: string }> = {
  borrador:               { label: 'Borrador',               cls: 'bg-slate-100 text-slate-700' },
  pendiente_aprobacion:   { label: 'Pendiente de aprobación', cls: 'bg-warning-100 text-warning-800' },
  aprobado:               { label: '✓ Aprobado',             cls: 'bg-green-100 text-green-800' },
  enviado:                { label: '✓ Enviado al proveedor', cls: 'bg-green-100 text-green-800' },
  parcialmente_recibido:  { label: '✓ Parcialmente recibido',cls: 'bg-green-100 text-green-800' },
  recibido:               { label: '✓ Recibido',             cls: 'bg-green-100 text-green-800' },
  cancelado:              { label: '✕ Cancelado',            cls: 'bg-danger-100 text-danger-800' },
};
// ------------------------------------------------------------------ Tarjeta
function Aviso({ n, onAttend, onEscalate }: { n: SupplyNotice; onAttend: () => void; onEscalate: () => void }) {
  const abierto = n.status === 'abierto';
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const handlePdf = async () => {
    if (!n.purchase_order_id) return;
    setDownloadingPdf(true);
    try {
      await purchaseOrderService.downloadPdf(n.purchase_order_id);
    } catch (e) {
      toast.error(await blobErrorMessage(e, 'No se pudo generar el PDF'));
    } finally {
      setDownloadingPdf(false);
    }
  };
  return (
    <li
      className={clsx(
        'rounded-xl border bg-white p-4',
        abierto && n.priority === 'importante' ? 'border-danger-200 ring-1 ring-danger-100' : 'border-slate-200',
        !abierto && 'opacity-80',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={KIND[n.kind].tone}>{KIND[n.kind].label}</Badge>
        {n.priority === 'importante' && abierto && <Badge tone="danger">Importante</Badge>}
        {!abierto && <Badge tone="success">Atendido</Badge>}
        {n.kind === 'pedido_aprobacion' && n.order_status && ORDER_STATUS_INFO[n.order_status] && (
          <span className={`inline-flex items-center rounded-full px-3 py-0.5 text-sm font-bold ${ORDER_STATUS_INFO[n.order_status].cls}`}>
            {ORDER_STATUS_INFO[n.order_status].label}
          </span>
        )}
        <span className="ml-auto text-xs text-slate-500">
          #{n.id} · {formatDateTime(n.created_at)}
        </span>
      </div>
      {n.kind === 'pedido_aprobacion' && n.order_note && (
        <div className={clsx('mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-sm font-medium',
          n.order_status === 'cancelado' ? 'bg-danger-50 text-danger-800' : 'bg-slate-50 text-slate-700'
        )}>
          <span className="mt-0.5 shrink-0 text-base leading-none">
            {n.order_status === 'cancelado' ? '✕' : n.order_status === 'aprobado' ? '✓' : 'ℹ'}
          </span>
          <span><span className="font-semibold">Motivo:</span> {n.order_note}</span>
        </div>
      )}
      <p className="mt-2 text-sm text-slate-600">
        <span className="font-medium text-slate-900">{n.created_by}</span>
        {n.section && <> · {n.section}</>} → {n.target_roles.map((r) => DESTINO[r] ?? r).join(' y ')}
      </p>
      {n.product_name && (
        <p className="mt-1 text-sm">
          <span className="font-medium text-slate-900">{n.product_name}</span>
          {n.useful_stock != null && (
            <span className="ml-2 text-xs text-slate-500">
              stock útil en el sistema: {formatNumber(n.useful_stock)} {n.unit ?? ''}
            </span>
          )}
        </p>
      )}
      <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{n.message}</p>
      <div className="mt-2 flex flex-wrap gap-3 text-sm">
        {n.order_number && n.purchase_order_id && (
          <>
            <Link to={`/orders/${n.purchase_order_id}`} className="inline-flex items-center gap-1 text-primary-700 hover:underline">
              Pedido {n.order_number} <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-primary-700 hover:underline"
              onClick={handlePdf}
              disabled={downloadingPdf}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden />
              {downloadingPdf ? 'Generando…' : 'Descargar PDF'}
            </button>
          </>
        )}
        {n.invoice_id && (
          <button
            type="button"
            className="inline-flex items-center gap-1 text-primary-700 hover:underline"
            onClick={() =>
              invoiceService.download({ id: n.invoice_id!, file_name: n.invoice_file ?? 'factura' }).catch((e) => toast.error(getErrorMessage(e)))
            }
          >
            <Download className="h-3.5 w-3.5" aria-hidden /> Descargar factura {n.invoice_number ?? ''}
          </button>
        )}
        {n.kind === 'factura_bacteriologo' && (
          <Link to="/kardex" className="inline-flex items-center gap-1 font-medium text-primary-700 hover:underline">
            Ir a mi Kardex <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        )}
      </div>
      {!abierto && (
        <p className="mt-3 rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
          {n.attended_by} · {formatDateTime(n.attended_at)}
          {n.response && <>: {n.response}</>}
        </p>
      )}
      {(n.can_attend || n.can_escalate) && (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {n.can_escalate && (
            <button type="button" className="btn-secondary" onClick={onEscalate}>
              <BellRing className="h-4 w-4" aria-hidden /> Pasar a Pilar y Elizabeth
            </button>
          )}
          {n.can_attend && (
            <button type="button" className="btn-primary" onClick={onAttend}>
              <Check className="h-4 w-4" aria-hidden /> Marcar atendido
            </button>
          )}
        </div>
      )}
    </li>
  );
}

// ------------------------------------------------------------------ Página
export default function AvisosPage() {
  const { user } = useAuth();
  const refresh = useRefresh();
  const puedeAvisar = permissions.noticeRunningOut(user?.role) || permissions.noticeMissing(user?.role);
  const [box, setBox] = useState<'recibidos' | 'enviados'>(user?.role === 'bacteriologo' ? 'enviados' : 'recibidos');
  const [nuevo, setNuevo] = useState(false);
  const [atender, setAtender] = useState<SupplyNotice | null>(null);
  const [escalar, setEscalar] = useState<SupplyNotice | null>(null);
  const [texto, setTexto] = useState('');

  const list = useQuery({
    queryKey: ['notices', box],
    queryFn: async () => (await noticeService.list({ box })).data,
    refetchInterval: 60_000,
  });
  const attend = useMutation({
    mutationFn: ({ id, response }: { id: number; response: string | null }) => noticeService.attend(id, response),
    onSuccess: () => {
      toast.success('Aviso atendido');
      setAtender(null);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const escalate = useMutation({
    mutationFn: ({ id, message }: { id: number; message: string }) => noticeService.escalate(id, message),
    onSuccess: () => {
      toast.success('Aviso pasado a coordinación y estadística');
      setEscalar(null);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const avisos = list.data ?? [];
  const abiertos = avisos.filter((n) => n.status === 'abierto');
  const cerrados = avisos.filter((n) => n.status !== 'abierto');
  return (
    <div className="space-y-6">
      <PageHeader
        title="Avisos"
        description="Lo que antes se decía de palabra: «se está acabando» (bacteriólogo → bodega), «hace falta pedir» (bodega → Dra. Pilar y Elizabeth) y las facturas que sube la bodega."
        actions={
          puedeAvisar && (
            <button type="button" className="btn-primary" onClick={() => setNuevo(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Nuevo aviso
            </button>
          )
        }
      />
      <div className="flex gap-2" role="tablist" aria-label="Avisos">
        {(
          [
            ['recibidos', 'Recibidos'],
            ['enviados', 'Enviados por mí'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={box === id}
            onClick={() => setBox(id)}
            className={
              box === id
                ? 'rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white'
                : 'rounded-lg bg-white px-4 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }
          >
            {label}
          </button>
        ))}
      </div>

      {list.isLoading ? (
        <SkeletonRows columns={3} rows={3} />
      ) : avisos.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
          <BellRing className="mx-auto h-8 w-8 text-slate-300" aria-hidden />
          <p className="mt-2 font-medium text-slate-700">{box === 'recibidos' ? 'No tienes avisos' : 'No has enviado avisos'}</p>
        </div>
      ) : (
        <>
          {abiertos.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold text-slate-700">Abiertos ({abiertos.length})</h2>
              <ul className="grid gap-4 lg:grid-cols-2">
                {abiertos.map((n) => (
                  <Aviso
                    key={n.id}
                    n={n}
                    onAttend={() => {
                      setTexto('');
                      setAtender(n);
                    }}
                    onEscalate={() => {
                      setTexto(n.product_name ? `Hace falta pedir ${n.product_name}. ${n.message}` : n.message);
                      setEscalar(n);
                    }}
                  />
                ))}
              </ul>
            </section>
          )}
          {cerrados.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold text-slate-700">Atendidos</h2>
              <ul className="grid gap-4 lg:grid-cols-2">
                {cerrados.map((n) => (
                  <Aviso key={n.id} n={n} onAttend={() => undefined} onEscalate={() => undefined} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <NuevoAvisoModal open={nuevo} onClose={() => setNuevo(false)} />
      <Modal
        open={!!atender}
        onClose={() => setAtender(null)}
        title={`Atender aviso #${atender?.id ?? ''}`}
        description="Quien avisó verá tu respuesta."
        busy={attend.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setAtender(null)}>
              Volver
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={attend.isPending}
              onClick={() => atender && attend.mutate({ id: atender.id, response: emptyToNull(texto) })}
            >
              Marcar atendido
            </button>
          </>
        }
      >
        <FormField label="Respuesta" multiline rows={3} value={texto} onChange={setTexto} hint="Opcional. Por ejemplo: se entrega mañana; va en el pedido de enero" />
      </Modal>
      <Modal
        open={!!escalar}
        onClose={() => setEscalar(null)}
        title="Pasar a la Dra. Pilar y a Elizabeth"
        description="Se crea un aviso importante para coordinación y estadística, y este queda atendido."
        busy={escalate.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setEscalar(null)}>
              Volver
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={texto.trim().length < 3 || escalate.isPending}
              onClick={() => escalar && escalate.mutate({ id: escalar.id, message: texto.trim() })}
            >
              Enviar
            </button>
          </>
        }
      >
        <FormField label="Aviso" required multiline rows={3} value={texto} onChange={setTexto} />
      </Modal>
    </div>
  );
}
