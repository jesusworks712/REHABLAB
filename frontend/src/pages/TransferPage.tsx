import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import Combobox from '@/components/ui/Combobox';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useSections, useWarehouses } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { lotService } from '@/services/api';
import { transferService } from '@/services/labApi';
import type { Transfer, TransferStatus } from '@/types';

const STATUS: Record<TransferStatus, { label: string; tone: BadgeTone }> = {
  pendiente: { label: 'Pendiente', tone: 'warning' },
  confirmado: { label: 'Confirmado', tone: 'success' },
  rechazado: { label: 'Rechazado', tone: 'danger' },
};

function NewTransferModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [lotId, setLotId] = useState<number | null>(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { data: warehouses = [] } = useWarehouses();
  const { data: sections = [] } = useSections();
  const lots = useQuery({ queryKey: ['lots', 'usable'], queryFn: async () => (await lotService.list()).data, enabled: open });
  const lot = lots.data?.find((l) => l.id === lotId);

  const create = useMutation({
    mutationFn: transferService.create,
    onSuccess: () => {
      toast.success('Traslado solicitado. Debe confirmarlo quien recibe.');
      qc.invalidateQueries({ queryKey: ['transfers'] });
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const qty = parseDecimal(quantity);
    if (!lot) return setError('Selecciona el lote');
    if (!warehouseId) return setError('Selecciona la bodega de destino');
    if (qty == null || Number.isNaN(qty) || qty <= 0) return setError('Escribe una cantidad mayor que cero');
    if (qty > lot.current_quantity) return setError(`El lote solo tiene ${formatNumber(lot.current_quantity)}`);
    setError(null);
    create.mutate({
      lot_id: lot.id,
      to_warehouse_id: Number(warehouseId),
      to_section_id: sectionId ? Number(sectionId) : null,
      quantity: qty,
      notes: emptyToNull(notes),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nuevo traslado"
      description="Mueve existencias de un lote a otra bodega o sección. El inventario cambia cuando se confirma."
      busy={create.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="transfer-form" className="btn-primary" disabled={create.isPending}>
            Solicitar traslado
          </button>
        </>
      }
    >
      <form id="transfer-form" onSubmit={submit} className="space-y-4">
        <Combobox
          label="Lote"
          required
          value={lotId}
          onChange={setLotId}
          placeholder={lots.isLoading ? 'Cargando lotes…' : 'Busca por producto o número de lote'}
          options={(lots.data ?? [])
            .filter((l) => l.current_quantity > 0)
            .map((l) => ({
              value: l.id,
              label: `${l.product?.name ?? `Producto #${l.product_id}`} · lote ${l.lot_number}`,
              detail: `${l.warehouse?.name ?? 'Sin bodega'} · ${formatNumber(l.current_quantity)} disp. · vence ${formatDate(l.expiry_date)}`,
            }))}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Bodega de destino"
            required
            value={warehouseId}
            onChange={setWarehouseId}
            placeholder="Selecciona…"
            options={warehouses.filter((w) => w.id !== lot?.warehouse_id).map((w) => ({ value: w.id, label: w.name }))}
          />
          <SelectField
            label="Sección que recibe"
            value={sectionId}
            onChange={setSectionId}
            placeholder="(Opcional)"
            options={sections.map((s) => ({ value: s.id, label: s.name }))}
          />
        </div>
        <FormField
          label="Cantidad"
          required
          inputMode="decimal"
          value={quantity}
          onChange={setQuantity}
          hint={lot ? `Disponible en el lote: ${formatNumber(lot.current_quantity)}` : undefined}
        />
        <FormField label="Observaciones" multiline rows={2} value={notes} onChange={setNotes} />
        {error && <p className="text-sm text-danger-700">{error}</p>}
      </form>
    </Modal>
  );
}

export default function TransferPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<TransferStatus | ''>('pendiente');
  const [open, setOpen] = useState(false);
  const [rejecting, setRejecting] = useState<Transfer | null>(null);
  const [reason, setReason] = useState('');
  const transfers = useQuery({
    queryKey: ['transfers', status],
    queryFn: async () => (await transferService.list(status || undefined)).data,
  });

  const refresh = () => {
    for (const key of [['transfers'], ['lots'], ['products'], ['inventory']]) qc.invalidateQueries({ queryKey: key });
  };
  const confirm = useMutation({
    mutationFn: (id: number) => transferService.confirm(id),
    onSuccess: () => {
      toast.success('Traslado confirmado: el inventario quedó en la bodega de destino');
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const reject = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => transferService.reject(id, reason),
    onSuccess: () => {
      toast.success('Traslado rechazado');
      setRejecting(null);
      refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const columns: Column<Transfer>[] = [
    { key: 'date', header: 'Solicitado', sortValue: (t) => t.created_at, render: (t) => <span className="whitespace-nowrap text-xs">{formatDateTime(t.created_at)}</span> },
    {
      key: 'product',
      header: 'Producto / lote',
      sortValue: (t) => t.product_name,
      render: (t) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{t.product_name}</p>
          <p className="text-xs text-slate-500">
            Lote <span className="font-mono">{t.lot_number}</span> · vence {formatDate(t.expiry_date)}
          </p>
        </div>
      ),
    },
    { key: 'qty', header: 'Cantidad', align: 'right', render: (t) => <span className="tabular-nums">{formatNumber(t.quantity)} {t.unit ?? ''}</span> },
    {
      key: 'route',
      header: 'Desde → hacia',
      render: (t) => (
        <span className="text-xs">
          {t.from_warehouse ?? '—'}
          {t.from_section ? ` (${t.from_section})` : ''} → {t.to_warehouse ?? '—'}
          {t.to_section ? ` (${t.to_section})` : ''}
        </span>
      ),
    },
    { key: 'by', header: 'Solicitó', hideOnMobile: true, render: (t) => t.requested_by ?? '—' },
    {
      key: 'status',
      header: 'Estado',
      render: (t) => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
          {t.status === 'confirmado' && <span className="text-xs text-slate-500">{t.confirmed_by}</span>}
          {t.rejection_reason && <span className="text-xs text-slate-500">{t.rejection_reason}</span>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (t) =>
        t.status === 'pendiente' ? (
          <div className="flex justify-end gap-1">
            <button type="button" className="btn-secondary px-2 py-1 text-xs" disabled={confirm.isPending} onClick={() => confirm.mutate(t.id)}>
              <Check className="h-4 w-4" aria-hidden /> Confirmar
            </button>
            <button
              type="button"
              className="btn-ghost px-2 py-1 text-xs text-danger-700"
              onClick={() => {
                setReason('');
                setRejecting(t);
              }}
            >
              <X className="h-4 w-4" aria-hidden /> Rechazar
            </button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Traslados entre bodegas"
        description="Quien recibe confirma el traslado; solo entonces se mueve el inventario (con su movimiento de salida y entrada)."
        actions={
          <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Nuevo traslado
          </button>
        }
      />
      <div>
        <DataTable
          data={transfers.data}
          columns={columns}
          rowKey={(t) => t.id}
          loading={transfers.isLoading}
          emptyMessage="No hay traslados con este estado"
          searchText={(t) => `${t.product_name} ${t.lot_number}`}
          toolbar={
            <SelectField
              value={status}
              onChange={(v) => setStatus(v as TransferStatus | '')}
              placeholder="Todos los estados"
              aria-label="Estado"
              options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))}
            />
          }
        />
      </div>

      <NewTransferModal open={open} onClose={() => setOpen(false)} />
      <Modal
        open={!!rejecting}
        onClose={() => setRejecting(null)}
        title="Rechazar traslado"
        busy={reject.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRejecting(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={reason.trim().length < 5 || reject.isPending}
              onClick={() => rejecting && reject.mutate({ id: rejecting.id, reason: reason.trim() })}
            >
              Rechazar
            </button>
          </>
        }
      >
        <FormField label="Motivo" required multiline rows={3} value={reason} onChange={setReason} hint="Mínimo 5 caracteres" />
      </Modal>
    </div>
  );
}
