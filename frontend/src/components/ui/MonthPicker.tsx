import { useId } from 'react';

import { todayBogota } from '@/lib/format';

/** Mes actual en hora de Bogotá, AAAA-MM. */
export function currentMonth(): string {
  return todayBogota().slice(0, 7);
}

/** Mes anterior (o `delta` meses) a uno dado, AAAA-MM. */
export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function splitMonth(ym: string): [number, number] {
  const [y, m] = ym.split('-').map(Number);
  return [y, m];
}

interface MonthPickerProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  max?: string;
}

/** Selector de mes (AAAA-MM). */
export default function MonthPicker({ label = 'Mes', value, onChange, max }: MonthPickerProps) {
  const id = useId();
  return (
    <div className="w-56 max-w-full">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input id={id} type="month" className="input" value={value} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </div>
  );
}
