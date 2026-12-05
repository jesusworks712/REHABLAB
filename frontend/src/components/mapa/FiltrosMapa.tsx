import clsx from 'clsx';
import { Pause, Radio, RefreshCw } from 'lucide-react';

import SelectField from '@/components/ui/SelectField';
import type { MapaAgrupar } from '@/types';

export type Periodo = 'hoy' | '7d' | '30d';
export const PERIODOS: { value: Periodo; label: string }[] = [
  { value: 'hoy', label: 'Hoy' },
  { value: '7d', label: 'Últimos 7 días' },
  { value: '30d', label: 'Últimos 30 días' },
];

export interface FiltrosValue {
  periodo: Periodo;
  seccion: string;
  tipo: string;
  agrupar: MapaAgrupar;
  enVivo: boolean;
}

interface Props {
  value: FiltrosValue;
  onChange: (v: FiltrosValue) => void;
  secciones: { id: number; name: string }[];
  eventos: { id: string; etiqueta: string }[];
  /** Solo admin y auditor pueden ver personas */
  puedeVerPersonas: boolean;
  onRefresh: () => void;
  refreshing: boolean;
}

export default function FiltrosMapa({ value, onChange, secciones, eventos, puedeVerPersonas, onRefresh, refreshing }: Props) {
  const set = (patch: Partial<FiltrosValue>) => onChange({ ...value, ...patch });
  return (
    <div className="flex flex-wrap items-end gap-3">
      <SelectField
        label="Período"
        value={value.periodo}
        onChange={(v) => set({ periodo: v as Periodo })}
        options={PERIODOS.map((p) => ({ value: p.value, label: p.label }))}
      />
      <SelectField
        label="Sección"
        value={value.seccion}
        onChange={(v) => set({ seccion: v })}
        placeholder="Todas"
        options={secciones.map((s) => ({ value: s.id, label: s.name }))}
      />
      <SelectField
        label="Tipo de evento"
        value={value.tipo}
        onChange={(v) => set({ tipo: v })}
        placeholder="Todos"
        options={eventos.map((e) => ({ value: e.id, label: e.etiqueta }))}
      />
      {puedeVerPersonas && (
        <SelectField
          label="Ver por"
          value={value.agrupar}
          onChange={(v) => set({ agrupar: v as MapaAgrupar })}
          options={[
            { value: 'rol', label: 'Rol' },
            { value: 'persona', label: 'Persona' },
          ]}
        />
      )}
      <div className="flex items-center gap-2">
        <div className="inline-flex rounded-lg ring-1 ring-slate-200" role="group" aria-label="Modo de actualización">
          <button
            type="button"
            aria-pressed={!value.enVivo}
            onClick={() => set({ enVivo: false })}
            className={clsx('inline-flex items-center gap-1.5 rounded-l-lg px-3 py-2 text-sm', !value.enVivo ? 'bg-slate-100 font-medium text-slate-900' : 'bg-white text-slate-600 hover:bg-slate-50')}
          >
            <Pause className="h-4 w-4" aria-hidden /> Quieto
          </button>
          <button
            type="button"
            aria-pressed={value.enVivo}
            onClick={() => set({ enVivo: true })}
            className={clsx('inline-flex items-center gap-1.5 rounded-r-lg px-3 py-2 text-sm', value.enVivo ? 'bg-primary-50 font-medium text-primary-700' : 'bg-white text-slate-600 hover:bg-slate-50')}
          >
            <Radio className={clsx('h-4 w-4', value.enVivo && 'motion-safe:animate-pulse')} aria-hidden /> En vivo (5 s)
          </button>
        </div>
        <button type="button" className="btn-secondary px-2.5" onClick={onRefresh} disabled={refreshing} aria-label="Actualizar ahora">
          <RefreshCw className={clsx('h-4 w-4', refreshing && 'motion-safe:animate-spin')} aria-hidden />
        </button>
      </div>
    </div>
  );
}
