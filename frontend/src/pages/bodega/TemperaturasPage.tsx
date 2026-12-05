import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Printer, Thermometer } from 'lucide-react';
import toast from 'react-hot-toast';
import clsx from 'clsx';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import MonthPicker, { currentMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import { formatDate, formatDateTime, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { temperatureService } from '@/services/bodegaApi';
import type { Fridge, Shift, TemperatureReading } from '@/types';

const TURNO: Record<Shift, string> = { am: '7:00 a. m.', pm: '2:00 p. m.' };
const grados = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1).replace('.', ',')} °C`);
const rango = (f: { min: number | null; max: number | null }) =>
  f.min == null && f.max == null ? 'sin rango configurado' : `${grados(f.min)} a ${grados(f.max)}`;
const fuera = (t: number, f: { min: number | null; max: number | null }) => (f.min != null && t < f.min) || (f.max != null && t > f.max);

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['temperatures'] });
}

// ------------------------------------------------------------------ Registro rápido
function Registro({ fridges }: { fridges: Fridge[] }) {
  const refresh = useRefresh();
  const hoy = todayBogota();
  const [warehouse, setWarehouse] = useState('');
  const [shift, setShift] = useState<Shift>(() => (Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Bogota' })) >= 14 ? 'pm' : 'am'));
  const [date, setDate] = useState(hoy);
  const [temp, setTemp] = useState('');
  const [action, setAction] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!warehouse && fridges.length) setWarehouse(String(fridges[0].id));
  }, [fridges, warehouse]);

  const fridge = fridges.find((f) => String(f.id) === warehouse);
  const t = parseDecimal(temp);
  const esFuera = fridge != null && t != null && !Number.isNaN(t) && fuera(t, fridge);

  const create = useMutation({
    mutationFn: temperatureService.create,
    onSuccess: (r) => {
      toast[r.data.out_of_range ? 'error' : 'success'](
        `${fridge?.name}: ${grados(r.data.temperature)} (${TURNO[r.data.shift]})${r.data.out_of_range ? ' FUERA DE RANGO, queda anotado' : ''}`,
      );
      setTemp('');
      setAction('');
      setError(null);
      refresh();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!fridge) return setError('Escoge la nevera');
    if (t == null || Number.isNaN(t)) return setError('Escribe la temperatura que marca el termómetro');
    if (esFuera && !action.trim()) return setError('Está fuera de rango: anota qué se hizo');
    setError(null);
    create.mutate({
      warehouse_id: fridge.id,
      shift,
      temperature: t,
      reading_date: date === hoy ? null : date,
      action_taken: emptyToNull(action),
    });
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-4 print:hidden">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900">
        <Thermometer className="h-5 w-5 text-accent" aria-hidden /> Registrar lectura
      </h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
        <SelectField
          label="Nevera"
          required
          value={warehouse}
          onChange={setWarehouse}
          options={fridges.map((f) => ({ value: String(f.id), label: f.name }))}
        />
        <SelectField
          label="Turno"
          required
          value={shift}
          onChange={(v) => setShift(v as Shift)}
          options={[
            { value: 'am', label: 'Mañana (7:00 a. m.)' },
            { value: 'pm', label: 'Tarde (2:00 p. m.)' },
          ]}
        />
        <FormField label="Fecha" type="date" required value={date} onChange={setDate} max={hoy} />
        <FormField label="Temperatura (°C)" required inputMode="decimal" value={temp} onChange={setTemp} placeholder="4,5" />
        <button type="submit" className="btn-primary mb-0.5" disabled={create.isPending}>
          Guardar
        </button>
      </div>
      {fridge && !esFuera && <p className="mt-2 text-xs text-slate-500">Rango permitido de {fridge.name}: {rango(fridge)}</p>}
      {esFuera && (
        <div className="mt-4 rounded-lg bg-danger-50 p-3">
          <p className="flex items-center gap-2 text-sm font-medium text-danger-700">
            <AlertTriangle className="h-4 w-4" aria-hidden /> {grados(t)} está fuera del rango de {fridge?.name} ({rango(fridge!)})
          </p>
          <FormField
            className="mt-2"
            label="Acción tomada"
            required
            multiline
            rows={2}
            value={action}
            onChange={setAction}
            hint="Por ejemplo: se cerró bien la puerta y se volvió a medir; se avisó a coordinación; se trasladaron los reactivos"
          />
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger-700">
          {error}
        </p>
      )}
    </form>
  );
}

// ------------------------------------------------------------------ Corrección
function CorregirModal({ reading, fridge, onClose }: { reading: TemperatureReading | null; fridge?: Fridge; onClose: () => void }) {
  const refresh = useRefresh();
  const [temp, setTemp] = useState('');
  const [action, setAction] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (reading) {
      setTemp(String(reading.temperature).replace('.', ','));
      setAction(reading.action_taken ?? '');
      setReason('');
      setError(null);
    }
  }, [reading]);
  const t = parseDecimal(temp);
  const lim = { min: reading?.min_allowed ?? null, max: reading?.max_allowed ?? null };
  const esFuera = t != null && !Number.isNaN(t) && fuera(t, lim);

  const correct = useMutation({
    mutationFn: () => temperatureService.correct(reading!.id, { temperature: t!, action_taken: emptyToNull(action), reason: reason.trim() }),
    onSuccess: () => {
      toast.success('Lectura corregida; el valor anterior queda en la auditoría');
      refresh();
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });
  const submit = () => {
    if (t == null || Number.isNaN(t)) return setError('Escribe la temperatura');
    if (esFuera && !action.trim()) return setError('Está fuera de rango: anota la acción tomada');
    if (reason.trim().length < 5) return setError('Escribe el motivo de la corrección');
    correct.mutate();
  };
  return (
    <Modal
      open={!!reading}
      onClose={onClose}
      title="Corregir lectura"
      description={reading ? `${fridge?.name ?? ''} · ${TURNO[reading.shift]} del ${formatDate(reading.reading_date)} · registró ${reading.recorded_by ?? '—'}` : undefined}
      busy={correct.isPending}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn-primary" onClick={submit} disabled={correct.isPending}>
            Guardar corrección
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {reading?.corrected_at && (
          <p className="rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Ya fue corregida por {reading.corrected_by} el {formatDateTime(reading.corrected_at)}: {reading.correction_reason}
          </p>
        )}
        <FormField label="Temperatura (°C)" required inputMode="decimal" value={temp} onChange={setTemp} hint={`Rango: ${rango(lim)}`} />
        <FormField label="Acción tomada" required={esFuera} multiline rows={2} value={action} onChange={setAction} />
        <FormField label="Motivo de la corrección" required multiline rows={2} value={reason} onChange={setReason} hint="Por ejemplo: error al digitar" />
        {error && (
          <p role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Página
function Celda({ r, onClick }: { r: TemperatureReading | null; onClick?: () => void }) {
  if (!r) return <td className="border border-slate-200 px-1 py-1 text-center text-slate-300">·</td>;
  const title = [
    `${grados(r.temperature)} · ${r.recorded_by ?? ''}`,
    r.action_taken ? `Acción: ${r.action_taken}` : '',
    r.corrected_at ? `Corregida: ${r.correction_reason}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const content = (
    <>
      {r.temperature.toFixed(1).replace('.', ',')}
      {r.corrected_at && <span className="text-[9px] align-super">*</span>}
    </>
  );
  return (
    <td
      title={title}
      className={clsx(
        'border border-slate-200 px-1 py-1 text-center tabular-nums',
        r.out_of_range ? 'bg-danger-100 font-semibold text-danger-700' : 'text-slate-800',
      )}
    >
      {onClick ? (
        <button type="button" onClick={onClick} className="w-full rounded hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={`Corregir ${title}`}>
          {content}
        </button>
      ) : (
        content
      )}
    </td>
  );
}

export default function TemperaturasPage() {
  const { user } = useAuth();
  const registra = permissions.recordTemperatures(user?.role);
  const corrige = permissions.correctTemperatures(user?.role);
  const [month, setMonth] = useState(currentMonth());
  const [year, m] = splitMonth(month);
  const [editar, setEditar] = useState<TemperatureReading | null>(null);

  const fridges = useQuery({ queryKey: ['temperatures', 'fridges'], queryFn: async () => (await temperatureService.fridges()).data });
  const sheet = useQuery({ queryKey: ['temperatures', 'sheet', month], queryFn: async () => (await temperatureService.sheet(year, m)).data });
  const today = useQuery({ queryKey: ['temperatures', 'today'], queryFn: async () => (await temperatureService.today()).data, enabled: registra, refetchInterval: 300_000 });

  const faltanHoy = (today.data?.missing ?? []).filter((x) => {
    const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Bogota' }));
    return h >= (x.shift === 'am' ? 7 : 14);
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Temperaturas de neveras"
        description="Lectura diaria a las 7:00 a. m. y a las 2:00 p. m. con el termómetro digital. Fuera de rango se anota la acción tomada."
        actions={
          <button type="button" className="btn-secondary print:hidden" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden /> Imprimir planilla
          </button>
        }
      />

      {fridges.isSuccess && fridges.data.length === 0 ? (
        <p className="rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700">
          No hay neveras con control de temperatura. En Configuración → Bodegas marca «Controla temperatura» y su rango (por ejemplo 2 a 8 °C).
        </p>
      ) : (
        <>
          {registra && faltanHoy.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700 print:hidden">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Falta tomar hoy: {faltanHoy.map((x) => `${x.warehouse} (${x.shift_label})`).join(', ')}
              </span>
            </p>
          )}
          {registra && fridges.data && <Registro fridges={fridges.data} />}
        </>
      )}

      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <MonthPicker value={month} onChange={setMonth} max={currentMonth()} />
        {corrige && <p className="text-xs text-slate-500">Haz clic en una lectura para corregirla (queda el motivo en la auditoría).</p>}
      </div>

      {sheet.isLoading ? (
        <SkeletonRows columns={6} rows={4} />
      ) : (
        sheet.data?.warehouses.map((w) => (
          <section key={w.id} className="break-inside-avoid rounded-xl border border-slate-200 bg-white p-4">
            <header className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold text-slate-900">
                {w.name} <span className="text-sm font-normal text-slate-500">· {sheet.data.period} · rango {rango(w)}</span>
              </h2>
              <p className="text-sm text-slate-600">
                {w.readings} lecturas · mín. {grados(w.min_read)} · máx. {grados(w.max_read)}
                {w.out_of_range > 0 && <span className="ml-2 font-medium text-danger-700">{w.out_of_range} fuera de rango</span>}
                {w.missing > 0 && <span className="ml-2 font-medium text-warning-700">{w.missing} sin tomar</span>}
              </p>
            </header>
            <div className="relative mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr>
                    <th scope="col" className="w-24 border border-slate-200 bg-slate-50 px-2 py-1 text-left font-medium text-slate-600">
                      Día
                    </th>
                    {w.days.map((d) => (
                      <th key={d.day} scope="col" className="border border-slate-200 bg-slate-50 px-1 py-1 font-medium text-slate-600">
                        {d.day}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(['am', 'pm'] as const).map((s) => (
                    <tr key={s}>
                      <th scope="row" className="whitespace-nowrap border border-slate-200 bg-slate-50 px-2 py-1 text-left font-medium text-slate-600">
                        {TURNO[s]}
                      </th>
                      {w.days.map((d) => (
                        <Celda key={d.day} r={d[s]} onClick={corrige && d[s] ? () => setEditar(d[s]) : undefined} />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {w.days.some((d) => d.am?.out_of_range || d.pm?.out_of_range) && (
              <ul className="mt-3 space-y-1 text-xs text-slate-700">
                {w.days.flatMap((d) =>
                  (['am', 'pm'] as const)
                    .map((s) => d[s])
                    .filter((r): r is TemperatureReading => !!r?.out_of_range)
                    .map((r) => (
                      <li key={r.id}>
                        <span className="font-medium text-danger-700">
                          {formatDate(r.reading_date)} {TURNO[r.shift]}: {grados(r.temperature)}
                        </span>{' '}
                        — {r.action_taken} ({r.recorded_by})
                      </li>
                    )),
                )}
              </ul>
            )}
          </section>
        ))
      )}

      <CorregirModal reading={editar} fridge={fridges.data?.find((f) => f.id === editar?.warehouse_id)} onClose={() => setEditar(null)} />
    </div>
  );
}
