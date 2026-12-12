import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useSuppliers } from '@/hooks/useProducts';
import { formatCOP } from '@/lib/format';
import { lotService } from '@/services/api';
import type { Lot, LotUpdate } from '@/types';

interface Props {
  lot: Lot | null;
  onClose: () => void;
}

export default function LotQuickEditModal({ lot, onClose }: Props) {
  const { data: suppliers = [] } = useSuppliers();
  const qc = useQueryClient();

  const [supplier_id, setSupplierId] = useState('');
  const [unit_cost, setUnitCost] = useState('');
  const [purchase_price, setPurchasePrice] = useState('');
  const [invoice_number, setInvoiceNumber] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!lot) return;
    setSupplierId(lot.supplier_id ? String(lot.supplier_id) : '');
    setUnitCost(String(lot.unit_cost));
    setPurchasePrice(lot.purchase_price != null ? String(lot.purchase_price) : '');
    setInvoiceNumber(lot.invoice_number ?? '');
    setNotes(lot.notes ?? '');
  }, [lot]);

  const mutation = useMutation({
    mutationFn: async (data: LotUpdate) => (await lotService.update(lot!.id, data)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lots'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      toast.success('Lote actualizado');
      onClose();
    },
  });

  if (!lot) return null;

  const handleSave = () => {
    const cost = parseFloat(unit_cost);
    if (Number.isNaN(cost) || cost <= 0) { toast.error('El costo unitario debe ser mayor que cero'); return; }

    const pp = purchase_price ? parseFloat(purchase_price) : null;
    if (pp != null && (Number.isNaN(pp) || pp < 0)) { toast.error('El precio de compra es inválido'); return; }

    const data: LotUpdate = {
      supplier_id: supplier_id ? Number(supplier_id) : null,
      unit_cost: cost,
      purchase_price: pp,
      invoice_number: invoice_number.trim() || null,
      notes: notes.trim() || null,
    };

    mutation.mutate(data);
  };

  const missing: string[] = [];
  if (!lot.supplier_id) missing.push('proveedor');
  if (lot.unit_cost <= 1) missing.push('costo unitario real');
  if (!lot.invoice_number) missing.push('número de factura');

  return (
    <Modal
      open
      onClose={onClose}
      title="Edición rápida de lote"
      description={`${lot.product?.name ?? 'Producto'} · Lote ${lot.lot_number}`}
      size="md"
      busy={mutation.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={mutation.isPending}>
            Cancelar
          </button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={mutation.isPending}>
            {mutation.isPending ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </>
      }
    >
      {missing.length > 0 && (
        <div className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <strong>Datos faltantes:</strong> {missing.join(', ')}
        </div>
      )}

      <div className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-muted">
        <span className="font-medium">Cantidad:</span> {lot.current_quantity} · <span className="font-medium">Valor actual:</span> {formatCOP(lot.current_quantity * lot.unit_cost)} · <span className="font-medium">Vence:</span> {lot.expiry_date}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Proveedor"
          value={supplier_id}
          onChange={setSupplierId}
          placeholder="Sin proveedor"
          options={suppliers.map((s) => ({ value: s.id, label: s.business_name }))}
          className="sm:col-span-2"
        />
        <FormField
          label="Costo unitario"
          type="number"
          value={unit_cost}
          onChange={setUnitCost}
          required
          hint="Precio por unidad de medida (COP)"
        />
        <FormField
          label="Precio de compra"
          type="number"
          value={purchase_price}
          onChange={setPurchasePrice}
          placeholder="Opcional"
          hint="Precio total pagado por el lote"
        />
        <FormField
          label="Número de factura"
          value={invoice_number}
          onChange={setInvoiceNumber}
          placeholder="Ej.: FAC-12345"
        />
        <FormField
          label="Notas"
          value={notes}
          onChange={setNotes}
          placeholder="Observaciones del lote"
        />
      </div>
    </Modal>
  );
}
