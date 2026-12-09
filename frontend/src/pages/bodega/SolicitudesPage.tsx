import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, PackageCheck, Plus, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import Combobox from '@/components/ui/Combobox';
import ConfirmModal from '@/components/ui/ConfirmModal';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { requestService } from '@/services/bodegaApi';
import { kardexService } from '@/services/labApi';
import type { ReagentRequest, RequestStatus } from '@/types';

const STATUS: Record<RequestStatus, { label: string; tone: BadgeTone }> = {
  pendiente: { label: 'Por entregar', tone: 'warning' },
  entregada: { label: 'Entregada', tone: 'success' },
  rechazada: { label: 'No entregada', tone: 'danger' },
  cancelada: { label: 'Cancelada', tone: 'neutral' },
};

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    for (const key of [['requests'], ['lots'], ['products'], ['inventory'], ['kardex']]) qc.invalidateQueries({ queryKey: key });
  };
}

// ------------------------------------------------------------------ Nueva solicitud
interface Linea {
  product: number | null;
  quantity: string;
  /** Jair entrega por caja: si el producto tiene rendimiento, se pide en cajas por defecto */
  enCajas: boolean;
}
const LINEA: Linea = { product: null, quantity: '', enCajas: true };

function NuevaSolicitudModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const refresh = useRefresh();
  const [lineas, setLineas] = useState<Linea[]>([{ ...LINEA }]);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const products = useQuery({
    queryKey: ['kardex', 'products'],
    queryFn: async () => (await kardexService.products()).data,
    enabled: open,
  });
  useEffect(() => {
    if (open) {
      setLineas([{ ...LINEA }]);
      setNotes('');
      setError(null);
    }
  }, [open]);
  // Unidades por caja (solo si el producto tiene rendimiento > 1)
  const cajas = (p?: { units_per_presentation?: number | null }) =>
    p?.units_per_presentation && p.units_per_presentation > 1 ? p.units_per_presentation : null;
  const byId = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data]);

  const create = useMutation({
    mutationFn: requestService.create,
    onSuccess: (r) => {
      toast.success(`Solicitud ${r.data.number} enviada a la bodega`);
      refresh();
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const set = (i: number, patch: Partial<Linea>) => setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const items = [];
    for (const [i, l] of lineas.entries()) {
      const q = parseDecimal(l.quantity);
      if (!l.product) return setError(`Línea ${i + 1}: escoge el producto`);
      if (q == null || Number.isNaN(q) || q <= 0) return setError(`Línea ${i + 1}: escribe una cantidad mayor que cero`);
      const porCaja = cajas(byId.get(l.product));
      items.push({ product_id: l.product, quantity: l.enCajas && porCaja ? q * porCaja : q });
    }
    if (new Set(items.map((i) => i.product_id)).size !== items.length) return setError('Hay un producto repetido: junta las cantidades');
    setError(null);
    create.mutate({ items, notes: emptyToNull(notes) });
  };

  const sinProductos = products.isSuccess && products.data.length === 0;
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Nueva solicitud a la bodega"
      description="Pide lo que necesitas para el proceso; la bodega te entrega la caja del lote que vence primero y queda en tu Kardex."
      busy={create.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="request-form" className="btn-primary" disabled={create.isPending || sinProductos}>
            Enviar solicitud
          </button>
        </>
      }
    >
      <form id="request-form" onSubmit={submit} className="space-y-4">
        {sinProductos && (
          <p className="rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-700">
            No hay productos de tus secciones. Pide a coordinación que te asigne tus secciones y que los reactivos tengan su sección.
          </p>
        )}
        {lineas.map((l, i) => {
          const p = l.product ? byId.get(l.product) : undefined;
          return (
            <div key={i} className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
              <Combobox
                label={i === 0 ? 'Producto' : `Producto ${i + 1}`}
                required
                value={l.product}
                onChange={(v) => set(i, { product: v })}
                placeholder={products.isLoading ? 'Cargando…' : 'Busca por nombre o código'}
                options={(products.data ?? []).map((p) => ({
                  value: p.id,
                  label: p.name,
                  detail: [p.internal_code, p.section].filter(Boolean).join(' · '),
                }))}
              />
              <div>
                <FormField
                  label="Cantidad"
                  required
                  inputMode="decimal"
                  value={l.quantity}
                  onChange={(v) => set(i, { quantity: v })}
                  hint={
                    cajas(p) && l.enCajas
                      ? `cajas (×${formatNumber(cajas(p))} ${p?.unit ?? ''}${parseDecimal(l.quantity) ? ` = ${formatNumber((parseDecimal(l.quantity) ?? 0) * cajas(p)!)}` : ''})`
                      : (p?.unit ?? undefined)
                  }
                />
                {cajas(p) && (
                  <button type="button" className="mt-0.5 text-xs text-primary-700 hover:underline" onClick={() => set(i, { enCajas: !l.enCajas })}>
                    {l.enCajas ? `Pedir en ${p?.unit ?? 'unidades'}` : 'Pedir en cajas'}
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn-ghost mb-1 px-2 text-slate-500"
                aria-label={`Quitar la línea ${i + 1}`}
                disabled={lineas.length === 1}
                onClick={() => setLineas((ls) => ls.filter((_, j) => j !== i))}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
          );
        })}
        <button type="button" className="btn-secondary" onClick={() => setLineas((ls) => [...ls, { ...LINEA }])}>
          <Plus className="h-4 w-4" aria-hidden /> Otro producto
        </button>
        <FormField label="Observaciones" multiline rows={2} value={notes} onChange={setNotes} hint="Opcional: para qué proceso o si es urgente" />
        {error && (
          <p role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ Entregar
function EntregarModal({ requestId, onClose }: { requestId: number | null; onClose: () => void }) {
  const refresh = useRefresh();
  const detail = useQuery({
    queryKey: ['requests', 'detail', requestId],
    queryFn: async () => (await requestService.get(requestId!)).data,
    enabled: requestId != null,
  });
  // cantidades por "itemId:lotId"; se llenan en orden FEFO hasta cubrir lo pedido
  const [qty, setQty] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!detail.data) return;
    const inicial: Record<string, string> = {};
    for (const it of detail.data.items) {
      let falta = it.quantity;
      for (const lot of it.lots ?? []) {
        const n = Math.min(falta, lot.available);
        inicial[`${it.id}:${lot.lot_id}`] = n > 0 ? String(n) : '';
        falta -= n;
      }
    }
    setQty(inicial);
    setNotes('');
    setError(null);
  }, [detail.data]);

  const deliver = useMutation({
    mutationFn: (data: Parameters<typeof requestService.deliver>[1]) => requestService.deliver(requestId!, data),
    onSuccess: (r) => {
      toast.success(`Solicitud ${r.data.number} entregada: salió del inventario y quedó en el Kardex de ${r.data.requested_by ?? 'quien pidió'}`);
      refresh();
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const r = detail.data;
  const submit = () => {
    if (!r) return;
    const lines = [];
    for (const it of r.items) {
      let total = 0;
      for (const lot of it.lots ?? []) {
        const raw = qty[`${it.id}:${lot.lot_id}`] ?? '';
        if (!raw.trim()) continue;
        const n = parseDecimal(raw);
        if (n == null || Number.isNaN(n) || n < 0) return setError(`Cantidad inválida en el lote ${lot.lot_number}`);
        if (n === 0) continue;
        if (n > lot.available) return setError(`El lote ${lot.lot_number} solo tiene ${formatNumber(lot.available)}`);
        total += n;
        lines.push({ item_id: it.id, lot_id: lot.lot_id, quantity: n });
      }
      if (total > it.quantity + 1e-9) return setError(`De «${it.product_name}» se pidieron ${formatNumber(it.quantity)}`);
    }
    if (lines.length === 0) return setError('No hay nada para entregar. Si no hay existencias, usa «No entregar» con el motivo.');
    setError(null);
    deliver.mutate({ lines, notes: emptyToNull(notes) });
  };

  return (
    <Modal
      open={requestId != null}
      onClose={onClose}
      size="lg"
      title={r ? `Entregar ${r.number}` : 'Entregar solicitud'}
      description={r ? `${r.requested_by ?? ''}${r.section ? ` · ${r.section}` : ''} · ${formatDateTime(r.created_at)}` : undefined}
      busy={deliver.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn-primary" onClick={submit} disabled={!r || deliver.isPending}>
            <PackageCheck className="h-4 w-4" aria-hidden /> Registrar entrega
          </button>
        </>
      }
    >
      {!r ? (
        <SkeletonRows columns={3} rows={3} />
      ) : (
        <div className="space-y-5">
          <p className="text-sm text-slate-600">
            Los lotes van del que vence primero al último y ya están llenos con lo pedido. Ajusta si entregas otra caja o menos cantidad.
          </p>
          {r.items.map((it) => {
            const total = (it.lots ?? []).reduce((s, l) => s + (parseDecimal(qty[`${it.id}:${l.lot_id}`] ?? '') || 0), 0);
            return (
              <section key={it.id} className="rounded-lg border border-slate-200">
                <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-4 py-2">
                  <h3 className="font-medium text-slate-900">{it.product_name}</h3>
                  <p className="text-sm tabular-nums text-slate-600">
                    Pidió {formatNumber(it.quantity)} {it.unit ?? ''} · entregas{' '}
                    <span className={total + 1e-9 < it.quantity ? 'font-medium text-warning-700' : 'font-medium text-success-700'}>
                      {formatNumber(total)}
                    </span>
                  </p>
                </header>
                {(it.lots ?? []).length === 0 ? (
                  <p className="px-4 py-3 text-sm text-danger-700">No hay lotes disponibles sin vencer de este producto.</p>
                ) : (
                  <div className="relative overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-slate-500">
                        <tr>
                          <th className="px-4 py-2 font-medium">Lote</th>
                          <th className="px-4 py-2 font-medium">Vence</th>
                          <th className="px-4 py-2 font-medium">Dónde</th>
                          <th className="px-4 py-2 text-right font-medium">Disponible</th>
                          <th className="px-4 py-2 text-right font-medium">Entregar</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(it.lots ?? []).map((lot, idx) => (
                          <tr key={lot.lot_id}>
                            <td className="px-4 py-2 font-mono text-xs">
                              {lot.lot_number}
                              {idx === 0 && <span className="ml-2 rounded bg-primary-50 px-1.5 py-0.5 font-sans text-[10px] text-primary-700">primero</span>}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2 text-xs">
                              {formatDate(lot.expiry_date)}{' '}
                              <span className={lot.days_to_expiry < 180 ? 'text-danger-700' : lot.days_to_expiry <= 365 ? 'text-warning-700' : 'text-slate-500'}>
                                ({lot.days_to_expiry} d)
                              </span>
                            </td>
                            <td className="px-4 py-2 text-xs">{lot.warehouse ?? '—'}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{formatNumber(lot.available)}</td>
                            <td className="px-4 py-2 text-right">
                              <input
                                className="input w-24 text-right"
                                inputMode="decimal"
                                aria-label={`Cantidad a entregar del lote ${lot.lot_number}`}
                                value={qty[`${it.id}:${lot.lot_id}`] ?? ''}
                                onChange={(e) => setQty((q) => ({ ...q, [`${it.id}:${lot.lot_id}`]: e.target.value }))}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
          <FormField label="Observaciones de la entrega" multiline rows={2} value={notes} onChange={setNotes} hint="Opcional" />
          {error && (
            <p role="alert" className="text-sm text-danger-700">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ Página
function resumen(r: ReagentRequest) {
  return r.items.map((i) => `${i.product_name} (${formatNumber(i.quantity)}${i.unit ? ` ${i.unit}` : ''})`).join(' · ');
}

export default function SolicitudesPage() {
  const { user } = useAuth();
  const refresh = useRefresh();
  const entrega = permissions.deliverReagents(user?.role);
  const puedePedir = permissions.requestReagents(user?.role);
  const [tab, setTab] = useState<'pendientes' | 'todas'>(entrega ? 'pendientes' : 'todas');
  const [nueva, setNueva] = useState(false);
  const [entregar, setEntregar] = useState<number | null>(null);
  const [rechazar, setRechazar] = useState<ReagentRequest | null>(null);
  const [cancelar, setCancelar] = useState<ReagentRequest | null>(null);
  const [reason, setReason] = useState('');

  const pendientes = useQuery({
    queryKey: ['requests', 'pendiente'],
    queryFn: async () => (await requestService.list({ status: 'pendiente' })).data,
    refetchInterval: 60_000,
  });
  const todas = useQuery({
    queryKey: ['requests', 'all'],
    queryFn: async () => (await requestService.list()).data,
    enabled: tab === 'todas',
  });

  const reject = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => requestService.reject(id, reason),
    onSuccess: () => {
      toast.success('Solicitud marcada como no entregada; quien pidió verá el motivo');
      setRechazar(null);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const cancel = useMutation({
    mutationFn: (id: number) => requestService.cancel(id),
    onSuccess: () => {
      toast.success('Solicitud cancelada');
      setCancelar(null);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const columns: Column<ReagentRequest>[] = [
    { key: 'number', header: 'N.º', sortValue: (r) => r.id, render: (r) => <span className="font-mono text-xs">{r.number}</span> },
    { key: 'date', header: 'Solicitada', sortValue: (r) => r.created_at, render: (r) => <span className="whitespace-nowrap text-xs">{formatDateTime(r.created_at)}</span> },
    ...(user?.role !== 'bacteriologo'
      ? [{ key: 'by', header: 'Quién', sortValue: (r: ReagentRequest) => r.requested_by ?? '', render: (r: ReagentRequest) => r.requested_by ?? '—' }]
      : []),
    { key: 'items', header: 'Qué pidió', render: (r) => <span className="text-sm">{resumen(r)}</span> },
    {
      key: 'status',
      header: 'Estado',
      sortValue: (r) => r.status,
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
          {r.status === 'entregada' &&
            r.items.some((i) => i.delivered_quantity + 1e-9 < i.quantity) && <span className="text-xs text-warning-700">Entrega incompleta</span>}
          {r.resolution_notes && <span className="max-w-xs text-xs text-slate-500">{r.resolution_notes}</span>}
          {r.resolved_by && r.status !== 'pendiente' && <span className="text-xs text-slate-400">{r.resolved_by}</span>}
        </div>
      ),
    },
  ];

  const lista = pendientes.data ?? [];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Solicitudes a la bodega"
        description={
          entrega
            ? 'Lo que piden los bacteriólogos. Al entregar, sale del inventario (del lote que vence primero) y entra al Kardex de quien pidió.'
            : 'Pide a la bodega los reactivos e insumos de tu sección. Cuando te los entreguen, quedan como ingreso en tu Kardex.'
        }
        actions={
          puedePedir && (
            <button type="button" className="btn-primary" onClick={() => setNueva(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Nueva solicitud
            </button>
          )
        }
      />

      <div className="flex gap-2" role="tablist" aria-label="Solicitudes">
        {(
          [
            ['pendientes', `Por entregar${lista.length ? ` (${lista.length})` : ''}`],
            ['todas', user?.role === 'bacteriologo' ? 'Mis solicitudes' : 'Historial'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={
              tab === id
                ? 'rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white'
                : 'rounded-lg bg-white px-4 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'pendientes' ? (
        pendientes.isLoading ? (
          <SkeletonRows columns={3} rows={3} />
        ) : lista.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
            <PackageCheck className="mx-auto h-8 w-8 text-slate-300" aria-hidden />
            <p className="mt-2 font-medium text-slate-700">No hay solicitudes por entregar</p>
            <p className="text-sm text-slate-500">{entrega ? 'Cuando un bacteriólogo pida algo, aparece aquí.' : 'Tus solicitudes entregadas están en «Mis solicitudes».'}</p>
          </div>
        ) : (
          <ul className="grid gap-4 lg:grid-cols-2">
            {lista.map((r) => (
              <li key={r.id} className="flex flex-col rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium text-slate-900">
                    {r.requested_by} {r.section && <span className="text-sm font-normal text-slate-500">· {r.section}</span>}
                  </p>
                  <p className="text-xs text-slate-500">
                    <span className="font-mono">{r.number}</span> · {formatDateTime(r.created_at)}
                  </p>
                </div>
                <ul className="mt-3 flex-1 space-y-1 text-sm">
                  {r.items.map((i) => (
                    <li key={i.id} className="flex justify-between gap-4">
                      <span className="text-slate-700">{i.product_name}</span>
                      <span className="whitespace-nowrap tabular-nums text-slate-900">
                        {formatNumber(i.quantity)} {i.unit ?? ''}
                      </span>
                    </li>
                  ))}
                </ul>
                {r.notes && <p className="mt-2 rounded bg-slate-50 px-2 py-1 text-xs text-slate-600">{r.notes}</p>}
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  {entrega && (
                    <>
                      <button
                        type="button"
                        className="btn-ghost text-danger-700"
                        onClick={() => {
                          setReason('');
                          setRechazar(r);
                        }}
                      >
                        <X className="h-4 w-4" aria-hidden /> No entregar
                      </button>
                      <button type="button" className="btn-primary" onClick={() => setEntregar(r.id)}>
                        <Check className="h-4 w-4" aria-hidden /> Entregar
                      </button>
                    </>
                  )}
                  {r.requested_by_id === user?.id && (
                    <button type="button" className="btn-secondary" onClick={() => setCancelar(r)}>
                      Cancelar solicitud
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )
      ) : (
        <DataTable
          data={todas.data}
          columns={columns}
          rowKey={(r) => r.id}
          loading={todas.isLoading}
          emptyMessage={user?.role === 'bacteriologo' ? 'Aún no has hecho solicitudes' : 'Aún no hay solicitudes'}
          searchText={(r) => `${r.number} ${r.requested_by ?? ''} ${resumen(r)}`}
        />
      )}

      <NuevaSolicitudModal open={nueva} onClose={() => setNueva(false)} />
      <EntregarModal requestId={entregar} onClose={() => setEntregar(null)} />
      <Modal
        open={!!rechazar}
        onClose={() => setRechazar(null)}
        title={`No entregar ${rechazar?.number ?? ''}`}
        description="Quien pidió verá el motivo. No se mueve el inventario."
        busy={reject.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRechazar(null)}>
              Volver
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={reason.trim().length < 5 || reject.isPending}
              onClick={() => rechazar && reject.mutate({ id: rechazar.id, reason: reason.trim() })}
            >
              No entregar
            </button>
          </>
        }
      >
        <FormField label="Motivo" required multiline rows={3} value={reason} onChange={setReason} hint="Por ejemplo: no hay existencias, ya se entregó ayer" />
      </Modal>
      <ConfirmModal
        open={!!cancelar}
        onClose={() => setCancelar(null)}
        onConfirm={() => cancelar && cancel.mutate(cancelar.id)}
        title={`¿Cancelar ${cancelar?.number ?? ''}?`}
        message="La bodega ya no la verá como pendiente."
        confirmLabel="Cancelar solicitud"
        busy={cancel.isPending}
      />
    </div>
  );
}
