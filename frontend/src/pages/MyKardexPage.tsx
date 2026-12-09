import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, BellRing, FileSpreadsheet, Plus, Printer } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useSearchParams } from 'react-router-dom';

import KardexGridTable from '@/components/kardex/KardexGridTable';
import Badge from '@/components/ui/Badge';
import Combobox from '@/components/ui/Combobox';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import MonthPicker, { currentMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import { formatDate, formatDateTime, formatNumber, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { kardexService } from '@/services/labApi';
import type { KardexRecord, KardexType } from '@/types';

const TYPES: { value: KardexType; label: string; help: string }[] = [
  { value: 'salida', label: 'Salida (consumo)', help: 'Lo que usaste en la sección ese día.' },
  { value: 'ingreso', label: 'Ingreso', help: 'Lo que recibiste de la bodega para tu sección.' },
  { value: 'devolucion', label: 'Devolución', help: 'Lo que devolviste a la bodega sin usar.' },
];
const TYPE_LABEL: Record<KardexType, string> = { salida: 'Salida', ingreso: 'Ingreso', devolucion: 'Devolución' };

interface EntryModalProps {
  open: boolean;
  onClose: () => void;
  /** Bacteriólogo en cuyo nombre se registra (solo admin/coordinación) */
  userId?: string;
}

function EntryModal({ open, onClose, userId }: EntryModalProps) {
  const qc = useQueryClient();
  const [productId, setProductId] = useState<number | null>(null);
  const [lotId, setLotId] = useState('');
  const [date, setDate] = useState(todayBogota());
  const [type, setType] = useState<KardexType>('salida');
  const [quantity, setQuantity] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLotId('');
      setQuantity('');
      setNotes('');
      setError(null);
    }
  }, [open]);

  const products = useQuery({
    queryKey: ['kardex', 'products', userId ?? 'me'],
    queryFn: async () => (await kardexService.products(userId)).data,
    enabled: open,
  });
  const lots = useQuery({
    queryKey: ['kardex', 'lots', productId],
    queryFn: async () => (await kardexService.lots(productId!)).data,
    enabled: open && !!productId,
  });

  const create = useMutation({
    mutationFn: kardexService.create,
    onSuccess: () => {
      toast.success('Registro guardado');
      qc.invalidateQueries({ queryKey: ['kardex'] });
      setQuantity('');
      setNotes('');
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const qty = parseDecimal(quantity);
    if (!productId) return setError('Selecciona el reactivo o insumo');
    if (qty == null || Number.isNaN(qty) || qty <= 0) return setError('Escribe una cantidad mayor que cero');
    if (date > todayBogota()) return setError('La fecha no puede ser futura');
    setError(null);
    create.mutate({
      product_id: productId,
      lot_id: lotId ? Number(lotId) : null,
      entry_date: date,
      entry_type: type,
      quantity: qty,
      notes: emptyToNull(notes),
      user_id: userId ?? null,
    });
  };

  const unit = products.data?.find((p) => p.id === productId)?.unit ?? '';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Registrar en el Kardex"
      description="El Kardex es tu control personal: no mueve el inventario del sistema. Se compara con las salidas al cierre del mes."
      busy={create.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cerrar
          </button>
          <button type="submit" form="kardex-form" className="btn-primary" disabled={create.isPending}>
            Guardar registro
          </button>
        </>
      }
    >
      <form id="kardex-form" onSubmit={submit} className="space-y-4">
        <Combobox
          label="Reactivo / insumo"
          required
          value={productId}
          onChange={(v) => {
            setProductId(v);
            setLotId('');
          }}
          placeholder={products.isLoading ? 'Cargando…' : 'Busca por nombre o código'}
          hint={products.data && !products.data.length ? 'No tienes secciones asignadas. Pide a coordinación que te asigne una.' : 'Solo aparecen los productos de tus secciones'}
          options={(products.data ?? []).map((p) => ({ value: p.id, label: p.name, detail: [p.internal_code, p.section].filter(Boolean).join(' · ') }))}
        />
        <SelectField
          label="Lote"
          value={lotId}
          onChange={setLotId}
          placeholder="(Opcional)"
          disabled={!productId}
          options={(lots.data ?? []).map((l) => ({
            value: l.id,
            label: `${l.lot_number} · vence ${formatDate(l.expiry_date)} · ${formatNumber(l.current_quantity)} disp.`,
          }))}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Fecha" type="date" required max={todayBogota()} value={date} onChange={setDate} />
          <SelectField
            label="Tipo"
            required
            value={type}
            onChange={(v) => setType(v as KardexType)}
            options={TYPES.map((t) => ({ value: t.value, label: t.label }))}
            hint={TYPES.find((t) => t.value === type)?.help}
          />
        </div>
        <FormField label={`Cantidad${unit ? ` (${unit})` : ''}`} required inputMode="decimal" value={quantity} onChange={setQuantity} />
        <FormField label="Observaciones" multiline rows={2} value={notes} onChange={setNotes} />
        {error && <p className="text-sm text-danger-700">{error}</p>}
      </form>
    </Modal>
  );
}

/** Kardex personal del bacteriólogo (admin/coordinación pueden ver y registrar el de otro). */
export default function MyKardexPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const supervise = permissions.superviseKardex(user?.role);
  // La bodega (auxiliar) solo consulta: no registra ni anula
  const canWrite = permissions.kardex(user?.role);
  const [month, setMonth] = useState(currentMonth());
  const [exporting, setExporting] = useState(false);
  const [params] = useSearchParams();
  const [userId, setUserId] = useState(supervise ? params.get('usuario') ?? '' : '');
  const [open, setOpen] = useState(false);
  const [voiding, setVoiding] = useState<KardexRecord | null>(null);
  const [reason, setReason] = useState('');
  const [year, m] = splitMonth(month);

  const bacts = useQuery({
    queryKey: ['kardex', 'bacteriologists'],
    queryFn: async () => (await kardexService.bacteriologists()).data,
    enabled: supervise,
  });
  const grid = useQuery({
    queryKey: ['kardex', 'grid', month, userId],
    queryFn: async () => (await kardexService.grid({ year, month: m, user_id: userId || undefined })).data,
  });

  const voidEntry = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => kardexService.void(id, reason),
    onSuccess: () => {
      toast.success('Registro anulado (queda en el historial)');
      setVoiding(null);
      qc.invalidateQueries({ queryKey: ['kardex'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const columns: Column<KardexRecord>[] = [
    { key: 'date', header: 'Fecha', sortValue: (e) => e.entry_date, render: (e) => formatDate(e.entry_date) },
    { key: 'product', header: 'Producto', sortValue: (e) => e.product_name, render: (e) => e.product_name },
    { key: 'lot', header: 'Lote', hideOnMobile: true, render: (e) => (e.lot_number ? <span className="font-mono text-xs">{e.lot_number}</span> : '—') },
    { key: 'type', header: 'Tipo', render: (e) => TYPE_LABEL[e.entry_type] },
    { key: 'qty', header: 'Cantidad', align: 'right', render: (e) => <span className="tabular-nums">{formatNumber(e.quantity)}</span> },
    { key: 'notes', header: 'Observaciones', hideOnMobile: true, render: (e) => <span className="text-xs">{e.notes ?? ''}</span> },
    {
      key: 'state',
      header: 'Estado',
      render: (e) =>
        e.voided ? (
          <span title={e.void_reason ?? undefined}>
            <Badge tone="danger">Anulado</Badge>
          </span>
        ) : (
          <span className="text-xs text-slate-500">{formatDateTime(e.created_at)}</span>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (e) =>
        e.voided || !canWrite ? null : (
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs text-danger-700"
            onClick={() => {
              setReason('');
              setVoiding(e);
            }}
          >
            <Ban className="h-4 w-4" aria-hidden /> Anular
          </button>
        ),
    },
  ];

  const g = grid.data;
  const viewingOther = !!userId && userId !== user?.id;

  return (
    <div className="space-y-6">
      <PageHeader
        title={viewingOther && g ? `Kardex de ${g.user.full_name}` : 'Mi Kardex'}
        description={g?.sections.length ? `Secciones: ${g.sections.map((s) => s.name).join(', ')}` : 'Registro diario de ingresos, consumos y devoluciones por reactivo.'}
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            {user?.role === 'bacteriologo' && (
              <Link to="/avisos" className="btn-secondary" title="Avisar a la bodega que algo se está acabando">
                <BellRing className="h-4 w-4" aria-hidden /> Avisar que se acaba
              </Link>
            )}
            <button
              type="button"
              className="btn-secondary"
              disabled={exporting}
              onClick={async () => {
                setExporting(true);
                try {
                  await kardexService.exportExcel({ year, month: m, user_id: userId || undefined });
                } catch (e) {
                  toast.error(getErrorMessage(e, 'No se pudo descargar el Excel'));
                } finally {
                  setExporting(false);
                }
              }}
            >
              <FileSpreadsheet className="h-4 w-4" aria-hidden /> Excel (formato del laboratorio)
            </button>
            <button type="button" className="btn-secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden /> Imprimir
            </button>
            {canWrite && (
              <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden /> Nuevo registro
              </button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-4 print:hidden">
        <MonthPicker value={month} onChange={setMonth} max={currentMonth()} />
        {supervise && (
          <SelectField
            label="Bacteriólogo(a)"
            value={userId}
            onChange={setUserId}
            placeholder={canWrite ? 'Mi propio Kardex' : 'Elija un bacteriólogo(a)'}
            options={(bacts.data ?? []).map((b) => ({ value: b.id, label: `${b.full_name}${b.is_active ? '' : ' (inactivo)'}` }))}
          />
        )}
      </div>

      <div className="card p-4">
        <h2 className="mb-3 font-semibold text-slate-900">{g ? `Cuadrícula de ${g.label}` : 'Cuadrícula del mes'}</h2>
        {grid.isLoading ? <p className="py-8 text-center text-sm text-slate-500">Cargando…</p> : g && <KardexGridTable grid={g} />}
        {grid.isError && <p className="text-sm text-danger-700">{getErrorMessage(grid.error)}</p>}
      </div>

      <div className="card p-4 print:hidden">
        <h2 className="mb-3 font-semibold text-slate-900">Registros del mes</h2>
        <DataTable
          data={g?.entries}
          columns={columns}
          rowKey={(e) => e.id}
          loading={grid.isLoading}
          emptyMessage="Sin registros este mes"
          searchText={(e) => `${e.product_name} ${e.lot_number ?? ''} ${e.notes ?? ''}`}
          rowClassName={(e) => (e.voided ? 'opacity-60 line-through' : undefined)}
        />
      </div>

      <EntryModal open={open} onClose={() => setOpen(false)} userId={userId || undefined} />
      <Modal
        open={!!voiding}
        onClose={() => setVoiding(null)}
        title="Anular registro"
        description="Los registros no se borran: quedan anulados con el motivo, para la trazabilidad."
        busy={voidEntry.isPending}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setVoiding(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={reason.trim().length < 5 || voidEntry.isPending}
              onClick={() => voiding && voidEntry.mutate({ id: voiding.id, reason: reason.trim() })}
            >
              Anular
            </button>
          </>
        }
      >
        {voiding && (
          <p className="mb-3 text-sm text-slate-600">
            {TYPE_LABEL[voiding.entry_type]} de {formatNumber(voiding.quantity)} · {voiding.product_name} · {formatDate(voiding.entry_date)}
          </p>
        )}
        <FormField label="Motivo" required multiline rows={3} value={reason} onChange={setReason} hint="Mínimo 5 caracteres" />
      </Modal>
    </div>
  );
}
