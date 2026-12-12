import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import SelectField from '@/components/ui/SelectField';
import { useSections, useUnits, useUpdateProduct } from '@/hooks/useProducts';
import { getErrorMessage } from '@/lib/errors';
import type { ProductInput, ProductListItem } from '@/types';

interface Props {
  product: ProductListItem | null;
  onClose: () => void;
}

export default function QuickEditModal({ product, onClose }: Props) {
  const { data: sections = [] } = useSections();
  const { data: units = [] } = useUnits();
  const update = useUpdateProduct(product?.id ?? 0);

  const [skylab_code, setSkylabCode] = useState('');
  const [internal_code, setInternalCode] = useState('');
  const [section_id, setSectionId] = useState('');
  const [unit_id, setUnitId] = useState('');
  const [stock_minimum, setStockMinimum] = useState('');
  const [stock_maximum, setStockMaximum] = useState('');
  const [invima_registry, setInvimaRegistry] = useState('');
  const [invima_expiry_date, setInvimaExpiryDate] = useState('');

  useEffect(() => {
    if (!product) return;
    setSkylabCode(product.skylab_code ?? '');
    setInternalCode(product.internal_code ?? '');
    setSectionId(product.section_id ? String(product.section_id) : '');
    setUnitId(product.unit_id ? String(product.unit_id) : '');
    setStockMinimum(product.stock_minimum > 0 ? String(product.stock_minimum) : '');
    setStockMaximum(product.stock_maximum != null ? String(product.stock_maximum) : '');
    setInvimaRegistry(product.invima_registry ?? '');
    setInvimaExpiryDate(product.invima_expiry_date ?? '');
  }, [product]);

  if (!product) return null;

  const handleSave = async () => {
    if (!section_id) { toast.error('Selecciona la sección'); return; }
    if (!unit_id) { toast.error('Selecciona la unidad de medida'); return; }

    const minVal = stock_minimum ? parseFloat(stock_minimum) : 0;
    const maxVal = stock_maximum ? parseFloat(stock_maximum) : null;
    if (Number.isNaN(minVal) || minVal < 0) { toast.error('Stock mínimo inválido'); return; }
    if (maxVal != null && (Number.isNaN(maxVal) || maxVal < minVal)) { toast.error('Stock máximo inválido'); return; }
    if (invima_expiry_date && !invima_registry.trim()) { toast.error('Escribe el registro INVIMA si registras su fecha'); return; }

    const payload: ProductInput = {
      name: product.name,
      internal_code: internal_code.trim() || null,
      skylab_code: skylab_code.trim() || null,
      generic_name: product.generic_name ?? null,
      brand: product.brand ?? null,
      presentation: product.presentation ?? null,
      section_id: Number(section_id),
      unit_id: Number(unit_id),
      stock_minimum: minVal,
      stock_maximum: maxVal,
      units_per_presentation: product.units_per_presentation ?? 1,
      monthly_controls: product.monthly_controls ?? 0,
      invima_registry: invima_registry.trim() || null,
      invima_expiry_date: invima_expiry_date || null,
      is_reagent: product.is_reagent,
      requires_refrigeration: product.requires_refrigeration,
      product_type: product.product_type ?? null,
      risk_class: product.risk_class ?? null,
      storage_temperature_min: product.storage_temperature_min ?? null,
      storage_temperature_max: product.storage_temperature_max ?? null,
    };

    try {
      await update.mutateAsync(payload);
      toast.success('Producto actualizado');
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, 'No se pudo actualizar'));
    }
  };

  const missing: string[] = [];
  if (!product.skylab_code) missing.push('código de referencia');
  if (!product.section_id) missing.push('sección');
  if (product.stock_minimum === 0) missing.push('stock mínimo');
  if (!product.unit_id) missing.push('unidad de medida');
  if (!product.invima_registry) missing.push('registro INVIMA');

  return (
    <Modal
      open
      onClose={onClose}
      title="Edición rápida"
      description={product.name}
      size="md"
      busy={update.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={update.isPending}>
            Cancelar
          </button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={update.isPending}>
            {update.isPending ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </>
      }
    >
      {missing.length > 0 && (
        <div className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <strong>Datos faltantes:</strong> {missing.join(', ')}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Código de referencia"
          value={skylab_code}
          onChange={setSkylabCode}
          placeholder="Ej.: REF-12345"
        />
        <FormField
          label="Código interno"
          value={internal_code}
          onChange={setInternalCode}
        />
        <SelectField
          label="Sección del laboratorio"
          required
          value={section_id}
          onChange={setSectionId}
          placeholder="Selecciona…"
          options={sections.map((s) => ({ value: s.id, label: s.name }))}
        />
        <SelectField
          label="Unidad de medida"
          required
          value={unit_id}
          onChange={setUnitId}
          placeholder="Selecciona…"
          options={units.map((u) => ({ value: u.id, label: `${u.name} (${u.abbreviation})` }))}
        />
        <FormField
          label="Stock mínimo"
          type="number"
          value={stock_minimum}
          onChange={setStockMinimum}
          placeholder="0"
          hint="Debajo de este valor se muestra como «Bajo» o «Crítico»"
        />
        <FormField
          label="Stock máximo"
          type="number"
          value={stock_maximum}
          onChange={setStockMaximum}
          placeholder="Opcional"
        />
        <FormField
          label="Registro INVIMA"
          value={invima_registry}
          onChange={setInvimaRegistry}
          placeholder="Ej.: INVIMA 2023M-012345-R1"
        />
        <FormField
          label="Vencimiento INVIMA"
          type="date"
          value={invima_expiry_date}
          onChange={setInvimaExpiryDate}
        />
      </div>
    </Modal>
  );
}
