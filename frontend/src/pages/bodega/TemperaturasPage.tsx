import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Printer, Thermometer, Wind } from 'lucide-react';
import toast from 'react-hot-toast';
import clsx from 'clsx';

import FormField from '@/components/ui/FormField';
import Modal from '@/components/ui/Modal';
import MonthPicker, { currentMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import SelectField from '@/components/ui/SelectField';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { emptyToNull, parseDecimal } from '@/lib/forms';
import { formatDate, formatDateTime, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { sectionEnvService, temperatureService } from '@/services/bodegaApi';
import type {
  Fridge, SectionArea, SectionEnvReading, Shift, TemperatureReading,
} from '@/types';

const TURNO: Record<Shift, string> = { am: '7:00 a. m.', pm: '2:00 p. m.' };
const grados = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1).replace('.', ',')} °C`);
const porcentaje = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1).replace('.', ',')} %`);
const rango = (f: { min: number | null; max: number | null }) =>
  f.min == null && f.max == null ? 'sin rango' : `${grados(f.min)} a ${grados(f.max)}`;
const rangoH = (f: { min: number | null; max: number | null }) =>
  f.min == null && f.max == null ? 'sin rango' : `${porcentaje(f.min)} a ${porcentaje(f.max)}`;
const fuera = (t: number, f: { min: number | null; max: number | null }) =>
  (f.min != null && t < f.min) || (f.max != null && t > f.max);

function useRefreshNeveras() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['temperatures'] });
}
function useRefreshSecciones() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['section-env'] });
}

// ======================================================================
// NEVERAS
// ======================================================================

function RegistroNevera({ fridges }: { fridges: Fridge[] }) {
  const refresh = useRefreshNeveras();
  const hoy = todayBogota();
  const [warehouse, setWarehouse] = useState('');
  const [shift, setShift] = useState<Shift>(() =>
    Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Bogota' })) >= 14 ? 'pm' : 'am');
  const [date, setDate] = useState(hoy);
  const [temp, setTemp] = useState('');
  const [action, setAction] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!warehouse && fridges.length) setWarehouse(String(fridges[0].id)); }, [fridges, warehouse]);

  const fridge = fridges.find((f) => String(f.id) === warehouse);
  const t = parseDecimal(temp);
  const esFuera = fridge != null && t != null && !Number.isNaN(t) && fuera(t, { min: fridge.min, max: fridge.max });

  const create = useMutation({
    mutationFn: temperatureService.create,
    onSuccess: (r) => {
      toast[r.data.out_of_range ? 'error' : 'success'](
        `${fridge?.name}: ${grados(r.data.temperature)} (${TURNO[r.data.shift]})${r.data.out_of_range ? ' FUERA DE RANGO' : ''}`,
      );
      setTemp(''); setAction(''); setError(null); refresh();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!fridge) return setError('Escoge la nevera');
    if (t == null || Number.isNaN(t)) return setError('Escribe la temperatura');
    if (esFuera && !action.trim()) return setError('Está fuera de rango: anota qué se hizo');
    setError(null);
    create.mutate({ warehouse_id: fridge.id, shift, temperature: t, reading_date: date === hoy ? null : date, action_taken: emptyToNull(action) });
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-4 print:hidden">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900">
        <Thermometer className="h-5 w-5 text-accent" aria-hidden /> Registrar lectura de nevera
      </h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
        <SelectField label="Nevera" required value={warehouse} onChange={setWarehouse}
          options={fridges.map((f) => ({ value: String(f.id), label: f.name }))} />
        <SelectField label="Turno" required value={shift} onChange={(v) => setShift(v as Shift)}
          options={[{ value: 'am', label: 'Mañana (7:00 a. m.)' }, { value: 'pm', label: 'Tarde (2:00 p. m.)' }]} />
        <FormField label="Fecha" type="date" required value={date} onChange={setDate} max={hoy} />
        <FormField label="Temperatura (°C)" required inputMode="decimal" value={temp} onChange={setTemp} placeholder="4,5" />
        <button type="submit" className="btn-primary mb-0.5" disabled={create.isPending}>Guardar</button>
      </div>
      {fridge && !esFuera && <p className="mt-2 text-xs text-slate-500">Rango de {fridge.name}: {rango({ min: fridge.min, max: fridge.max })}</p>}
      {esFuera && (
        <div className="mt-4 rounded-lg bg-danger-50 p-3">
          <p className="flex items-center gap-2 text-sm font-medium text-danger-700">
            <AlertTriangle className="h-4 w-4" /> {grados(t)} fuera del rango de {fridge?.name}
          </p>
          <FormField className="mt-2" label="Acción tomada" required multiline rows={2} value={action} onChange={setAction} />
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger-700">{error}</p>}
    </form>
  );
}

function CorregirNeveraModal({ reading, fridge, onClose }: { reading: TemperatureReading | null; fridge?: Fridge; onClose: () => void }) {
  const refresh = useRefreshNeveras();
  const [temp, setTemp] = useState('');
  const [action, setAction] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (reading) { setTemp(String(reading.temperature).replace('.', ',')); setAction(reading.action_taken ?? ''); setReason(''); setError(null); }
  }, [reading]);
  const t = parseDecimal(temp);
  const lim = { min: reading?.min_allowed ?? null, max: reading?.max_allowed ?? null };
  const esFuera = t != null && !Number.isNaN(t) && fuera(t, lim);
  const correct = useMutation({
    mutationFn: () => temperatureService.correct(reading!.id, { temperature: t!, action_taken: emptyToNull(action), reason: reason.trim() }),
    onSuccess: () => { toast.success('Lectura corregida'); refresh(); onClose(); },
    onError: (e) => setError(getErrorMessage(e)),
  });
  const submit = () => {
    if (t == null || Number.isNaN(t)) return setError('Escribe la temperatura');
    if (esFuera && !action.trim()) return setError('Fuera de rango: anota la acción tomada');
    if (reason.trim().length < 5) return setError('Escribe el motivo de la corrección');
    correct.mutate();
  };
  return (
    <Modal open={!!reading} onClose={onClose} title="Corregir lectura de nevera"
      description={reading ? `${fridge?.name ?? ''} · ${TURNO[reading.shift]} del ${formatDate(reading.reading_date)}` : undefined}
      busy={correct.isPending}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn-primary" onClick={submit} disabled={correct.isPending}>Guardar corrección</button></>}>
      <div className="space-y-4">
        {reading?.corrected_at && (
          <p className="rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Corregida por {reading.corrected_by} el {formatDateTime(reading.corrected_at)}: {reading.correction_reason}
          </p>
        )}
        <FormField label="Temperatura (°C)" required inputMode="decimal" value={temp} onChange={setTemp} hint={`Rango: ${rango(lim)}`} />
        <FormField label="Acción tomada" required={esFuera} multiline rows={2} value={action} onChange={setAction} />
        <FormField label="Motivo de la corrección" required multiline rows={2} value={reason} onChange={setReason} />
        {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
      </div>
    </Modal>
  );
}

// ======================================================================
// SECCIONES — temperatura + humedad ambiente
// ======================================================================

function RegistroSeccion({ sections }: { sections: SectionArea[] }) {
  const refresh = useRefreshSecciones();
  const hoy = todayBogota();
  const [sectionId, setSectionId] = useState('');
  const [shift, setShift] = useState<Shift>(() =>
    Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Bogota' })) >= 14 ? 'pm' : 'am');
  const [date, setDate] = useState(hoy);
  const [temp, setTemp] = useState('');
  const [humidity, setHumidity] = useState('');
  const [action, setAction] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!sectionId && sections.length) setSectionId(String(sections[0].id)); }, [sections, sectionId]);

  const sec = sections.find((s) => String(s.id) === sectionId);
  const t = parseDecimal(temp);
  const h = parseDecimal(humidity);
  const tempFuera = sec != null && t != null && !Number.isNaN(t) && (sec.temp_min != null || sec.temp_max != null) &&
    fuera(t, { min: sec.temp_min, max: sec.temp_max });
  const humFuera = sec != null && h != null && !Number.isNaN(h) && (sec.humidity_min != null || sec.humidity_max != null) &&
    fuera(h, { min: sec.humidity_min, max: sec.humidity_max });
  const algFuera = tempFuera || humFuera;

  const create = useMutation({
    mutationFn: sectionEnvService.create,
    onSuccess: (r) => {
      toast[r.data.out_of_range ? 'error' : 'success'](
        `${sec?.name}: ${grados(r.data.temperature)} / ${porcentaje(r.data.humidity)} (${TURNO[r.data.shift]})${r.data.out_of_range ? ' FUERA DE RANGO' : ''}`,
      );
      setTemp(''); setHumidity(''); setAction(''); setError(null); refresh();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!sec) return setError('Escoge la sección');
    const tVal = temp.trim() ? t : null;
    const hVal = humidity.trim() ? h : null;
    if (tVal !== null && (tVal == null || Number.isNaN(tVal))) return setError('Temperatura inválida');
    if (hVal !== null && (hVal == null || Number.isNaN(hVal))) return setError('Humedad inválida');
    if (tVal === null && hVal === null) return setError('Registra al menos temperatura o humedad');
    if (algFuera && !action.trim()) return setError('Valor fuera de rango: anota qué se hizo');
    setError(null);
    create.mutate({
      section_id: sec.id, shift,
      reading_date: date === hoy ? null : date,
      temperature: tVal, humidity: hVal,
      action_taken: emptyToNull(action),
    });
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-4 print:hidden">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900">
        <Wind className="h-5 w-5 text-accent" aria-hidden /> Registrar lectura de sección
      </h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
        <SelectField label="Sección" required value={sectionId} onChange={setSectionId}
          options={sections.map((s) => ({ value: String(s.id), label: s.name }))} />
        <SelectField label="Turno" required value={shift} onChange={(v) => setShift(v as Shift)}
          options={[{ value: 'am', label: 'Mañana (7:00 a. m.)' }, { value: 'pm', label: 'Tarde (2:00 p. m.)' }]} />
        <FormField label="Fecha" type="date" required value={date} onChange={setDate} max={hoy} />
        <FormField label="Temperatura (°C)" inputMode="decimal" value={temp} onChange={setTemp} placeholder="22,5" />
        <FormField label="Humedad (%)" inputMode="decimal" value={humidity} onChange={setHumidity} placeholder="55,0" />
        <button type="submit" className="btn-primary mb-0.5" disabled={create.isPending}>Guardar</button>
      </div>
      {sec && (
        <p className="mt-2 text-xs text-slate-500">
          Rango {sec.name}: temp. {rango({ min: sec.temp_min, max: sec.temp_max })}
          {(sec.humidity_min != null || sec.humidity_max != null) && ` · humedad ${rangoH({ min: sec.humidity_min, max: sec.humidity_max })}`}
        </p>
      )}
      {algFuera && (
        <div className="mt-4 rounded-lg bg-danger-50 p-3">
          <p className="flex items-center gap-2 text-sm font-medium text-danger-700">
            <AlertTriangle className="h-4 w-4" />
            {tempFuera && `Temperatura ${grados(t)} fuera de rango. `}
            {humFuera && `Humedad ${porcentaje(h)} fuera de rango.`}
          </p>
          <FormField className="mt-2" label="Acción tomada" required multiline rows={2} value={action} onChange={setAction} />
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger-700">{error}</p>}
    </form>
  );
}

function CorregirSeccionModal({ reading, section, onClose }: { reading: SectionEnvReading | null; section?: SectionArea; onClose: () => void }) {
  const refresh = useRefreshSecciones();
  const [temp, setTemp] = useState('');
  const [humidity, setHumidity] = useState('');
  const [action, setAction] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (reading) {
      setTemp(reading.temperature != null ? String(reading.temperature).replace('.', ',') : '');
      setHumidity(reading.humidity != null ? String(reading.humidity).replace('.', ',') : '');
      setAction(reading.action_taken ?? ''); setReason(''); setError(null);
    }
  }, [reading]);
  const t = parseDecimal(temp);
  const h = parseDecimal(humidity);
  const tFuera = section && t != null && !Number.isNaN(t) && fuera(t, { min: section.temp_min, max: section.temp_max });
  const hFuera = section && h != null && !Number.isNaN(h) && fuera(h, { min: section.humidity_min, max: section.humidity_max });
  const algFuera = tFuera || hFuera;
  const correct = useMutation({
    mutationFn: () => sectionEnvService.correct(reading!.id, {
      temperature: temp.trim() ? t! : null,
      humidity: humidity.trim() ? h! : null,
      action_taken: emptyToNull(action),
      reason: reason.trim(),
    }),
    onSuccess: () => { toast.success('Lectura corregida'); refresh(); onClose(); },
    onError: (e) => setError(getErrorMessage(e)),
  });
  const submit = () => {
    if (algFuera && !action.trim()) return setError('Fuera de rango: anota la acción tomada');
    if (reason.trim().length < 5) return setError('Escribe el motivo de la corrección');
    correct.mutate();
  };
  return (
    <Modal open={!!reading} onClose={onClose} title="Corregir lectura de sección"
      description={reading ? `${section?.name ?? ''} · ${TURNO[reading.shift]} del ${formatDate(reading.reading_date)}` : undefined}
      busy={correct.isPending}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn-primary" onClick={submit} disabled={correct.isPending}>Guardar corrección</button></>}>
      <div className="space-y-4">
        {reading?.corrected_at && (
          <p className="rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Corregida por {reading.corrected_by} el {formatDateTime(reading.corrected_at)}: {reading.correction_reason}
          </p>
        )}
        <div className="grid grid-cols-2 gap-4">
          <FormField label="Temperatura (°C)" inputMode="decimal" value={temp} onChange={setTemp}
            hint={section ? `Rango: ${rango({ min: section.temp_min, max: section.temp_max })}` : ''} />
          <FormField label="Humedad (%)" inputMode="decimal" value={humidity} onChange={setHumidity}
            hint={section ? `Rango: ${rangoH({ min: section.humidity_min, max: section.humidity_max })}` : ''} />
        </div>
        <FormField label="Acción tomada" required={!!algFuera} multiline rows={2} value={action} onChange={setAction} />
        <FormField label="Motivo de la corrección" required multiline rows={2} value={reason} onChange={setReason} />
        {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
      </div>
    </Modal>
  );
}

// ======================================================================
// Celda de tabla compartida
// ======================================================================

function CeldaNevera({ r, onClick }: { r: TemperatureReading | null; onClick?: () => void }) {
  if (!r) return <td className="border border-slate-200 px-1 py-1 text-center text-slate-300">·</td>;
  const title = [`${grados(r.temperature)} · ${r.recorded_by ?? ''}`, r.action_taken ? `Acción: ${r.action_taken}` : '', r.corrected_at ? `Corregida: ${r.correction_reason}` : ''].filter(Boolean).join('\n');
  const content = <>{r.temperature.toFixed(1).replace('.', ',')}{r.corrected_at && <span className="text-[9px] align-super">*</span>}</>;
  return (
    <td title={title} className={clsx('border border-slate-200 px-1 py-1 text-center tabular-nums',
      r.out_of_range ? 'bg-danger-100 font-semibold text-danger-700' : 'text-slate-800')}>
      {onClick ? <button type="button" onClick={onClick} className="w-full rounded hover:bg-slate-100">{content}</button> : content}
    </td>
  );
}

function CeldaSeccion({ r, onClick }: { r: SectionEnvReading | null; onClick?: () => void }) {
  if (!r) return (
    <td className="border border-slate-200 px-1 py-1 text-center text-slate-300" colSpan={2}>·</td>
  );
  const isOut = r.out_of_range;
  const title = [
    r.temperature != null ? `Temp: ${grados(r.temperature)}` : '',
    r.humidity != null ? `Hum: ${porcentaje(r.humidity)}` : '',
    r.recorded_by ? `por ${r.recorded_by}` : '',
    r.action_taken ? `Acción: ${r.action_taken}` : '',
    r.corrected_at ? `Corregida: ${r.correction_reason}` : '',
  ].filter(Boolean).join('\n');
  const content = (
    <div className={clsx('flex flex-col items-center leading-tight text-[10px]', isOut ? 'text-danger-700 font-semibold' : 'text-slate-800')}>
      {r.temperature != null && <span>{r.temperature.toFixed(1).replace('.', ',')}°{r.corrected_at && <span className="align-super text-[8px]">*</span>}</span>}
      {r.humidity != null && <span className="text-blue-600">{r.humidity.toFixed(1).replace('.', ',')}%</span>}
    </div>
  );
  return (
    <td title={title} className={clsx('border border-slate-200 px-1 py-1 text-center tabular-nums', isOut && 'bg-danger-50')}>
      {onClick ? <button type="button" onClick={onClick} className="w-full rounded hover:bg-slate-100">{content}</button> : content}
    </td>
  );
}

// ======================================================================
// Página principal con pestañas
// ======================================================================

export default function TemperaturasPage() {
  const { user } = useAuth();
  const registra = permissions.recordTemperatures(user?.role);
  const corrige = permissions.correctTemperatures(user?.role);
  const [tab, setTab] = useState<'neveras' | 'secciones'>('neveras');
  const [month, setMonth] = useState(currentMonth());
  const [year, m] = splitMonth(month);
  const [editarNevera, setEditarNevera] = useState<TemperatureReading | null>(null);
  const [editarSeccion, setEditarSeccion] = useState<SectionEnvReading | null>(null);

  // Datos neveras
  const fridges = useQuery({ queryKey: ['temperatures', 'fridges'], queryFn: async () => (await temperatureService.fridges()).data });
  const sheetNeveras = useQuery({ queryKey: ['temperatures', 'sheet', month], queryFn: async () => (await temperatureService.sheet(year, m)).data });
  const todayNeveras = useQuery({ queryKey: ['temperatures', 'today'], queryFn: async () => (await temperatureService.today()).data, enabled: registra, refetchInterval: 300_000 });

  // Datos secciones (solo cuando la pestaña está activa)
  const sections = useQuery({ queryKey: ['section-env', 'sections'], queryFn: async () => (await sectionEnvService.sections()).data, enabled: tab === 'secciones' });
  const sheetSecciones = useQuery({ queryKey: ['section-env', 'sheet', month], queryFn: async () => (await sectionEnvService.sheet(year, m)).data, enabled: tab === 'secciones' });
  const todaySecciones = useQuery({ queryKey: ['section-env', 'today'], queryFn: async () => (await sectionEnvService.today()).data, enabled: registra && tab === 'secciones', refetchInterval: 300_000 });

  const faltanNeveras = (todayNeveras.data?.missing ?? []).filter((x) => {
    const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Bogota' }));
    return h >= (x.shift === 'am' ? 7 : 14);
  });
  const faltanSecciones = (todaySecciones.data?.missing ?? []).filter((x) => {
    const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Bogota' }));
    return h >= (x.shift === 'am' ? 7 : 14);
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Temperaturas"
        description="Registro diario a las 7:00 a. m. y 2:00 p. m. Fuera de rango se anota la acción tomada."
        actions={
          <button type="button" className="btn-secondary print:hidden" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden /> Imprimir planilla
          </button>
        }
      />

      {/* Pestañas */}
      <div className="flex gap-1 border-b border-slate-200 print:hidden">
        {(['neveras', 'secciones'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={clsx(
              'flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors',
              tab === t
                ? 'border-b-2 border-accent text-accent'
                : 'text-muted hover:text-ink',
            )}
          >
            {t === 'neveras' ? <Thermometer className="h-4 w-4" /> : <Wind className="h-4 w-4" />}
            {t === 'neveras' ? 'Neveras' : 'Secciones'}
          </button>
        ))}
      </div>

      {/* ---- NEVERAS ---- */}
      {tab === 'neveras' && (
        <>
          {fridges.isSuccess && fridges.data.length === 0 ? (
            <p className="rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700">
              No hay neveras con control de temperatura. En Configuración → Bodegas marca «Controla temperatura» y su rango.
            </p>
          ) : (
            <>
              {registra && faltanNeveras.length > 0 && (
                <p className="flex items-start gap-2 rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700 print:hidden">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Falta tomar hoy: {faltanNeveras.map((x) => `${x.warehouse} (${x.shift_label})`).join(', ')}
                </p>
              )}
              {registra && fridges.data && <RegistroNevera fridges={fridges.data} />}
            </>
          )}

          <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
            <MonthPicker value={month} onChange={setMonth} max={currentMonth()} />
            {corrige && <p className="text-xs text-slate-500">Haz clic en una lectura para corregirla.</p>}
          </div>

          {sheetNeveras.isLoading ? <div className="space-y-3">{[0,1,2].map(i=><div key={i} className="rounded-xl border border-slate-200 bg-white p-4"><Skeleton className="h-4 w-48 mb-3"/><Skeleton className="h-24"/></div>)}</div> : (
            sheetNeveras.data?.warehouses.map((w) => (
              <section key={w.id} className="break-inside-avoid rounded-xl border border-slate-200 bg-white p-4">
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-semibold text-slate-900">
                    {w.name} <span className="text-sm font-normal text-slate-500">· {sheetNeveras.data!.period} · rango {rango({ min: w.min, max: w.max })}</span>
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
                        <th scope="col" className="w-24 border border-slate-200 bg-slate-50 px-2 py-1 text-left font-medium text-slate-600">Día</th>
                        {w.days.map((d) => <th key={d.day} scope="col" className="border border-slate-200 bg-slate-50 px-1 py-1 font-medium text-slate-600">{d.day}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {(['am', 'pm'] as const).map((s) => (
                        <tr key={s}>
                          <th scope="row" className="whitespace-nowrap border border-slate-200 bg-slate-50 px-2 py-1 text-left font-medium text-slate-600">{TURNO[s]}</th>
                          {w.days.map((d) => <CeldaNevera key={d.day} r={d[s]} onClick={corrige && d[s] ? () => setEditarNevera(d[s]) : undefined} />)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {w.days.some((d) => d.am?.out_of_range || d.pm?.out_of_range) && (
                  <ul className="mt-3 space-y-1 text-xs text-slate-700">
                    {w.days.flatMap((d) => (['am', 'pm'] as const).map((s) => d[s]).filter((r): r is TemperatureReading => !!r?.out_of_range).map((r) => (
                      <li key={r.id}><span className="font-medium text-danger-700">{formatDate(r.reading_date)} {TURNO[r.shift]}: {grados(r.temperature)}</span> — {r.action_taken}</li>
                    )))}
                  </ul>
                )}
              </section>
            ))
          )}
          <CorregirNeveraModal reading={editarNevera} fridge={fridges.data?.find((f) => f.id === editarNevera?.warehouse_id)} onClose={() => setEditarNevera(null)} />
        </>
      )}

      {/* ---- SECCIONES ---- */}
      {tab === 'secciones' && (
        <>
          {sections.isError && (
            <p className="flex items-start gap-2 rounded-lg bg-danger-50 px-4 py-3 text-sm text-danger-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              No se pudo cargar la lista de secciones. Verifica que el servidor esté en línea y recarga la página.
            </p>
          )}
          {sections.isSuccess && sections.data.length === 0 ? (
            <p className="rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700">
              No hay secciones con control de ambiente. En <strong>Configuración → Secciones</strong> activa «Control de temperatura/humedad» y configura el rango.
            </p>
          ) : (
            <>
              {registra && faltanSecciones.length > 0 && (
                <p className="flex items-start gap-2 rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700 print:hidden">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Falta tomar hoy: {faltanSecciones.map((x) => `${x.section} (${x.shift_label})`).join(', ')}
                </p>
              )}
              {registra && sections.data && sections.data.length > 0 && <RegistroSeccion sections={sections.data} />}
            </>
          )}

          <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
            <MonthPicker value={month} onChange={setMonth} max={currentMonth()} />
            {corrige && <p className="text-xs text-slate-500">Haz clic en una lectura para corregirla.</p>}
          </div>

          {sheetSecciones.isLoading ? <div className="space-y-3">{[0,1,2].map(i=><div key={i} className="rounded-xl border border-slate-200 bg-white p-4"><Skeleton className="h-4 w-48 mb-3"/><Skeleton className="h-24"/></div>)}</div> : (
            sheetSecciones.data?.sections.map((s) => (
              <section key={s.id} className="break-inside-avoid rounded-xl border border-slate-200 bg-white p-4">
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-semibold text-slate-900">
                    {s.name}
                    <span className="text-sm font-normal text-slate-500">
                      {' · '}{sheetSecciones.data!.period}
                      {' · '}<Thermometer className="inline h-3 w-3" /> {rango({ min: s.temp_min, max: s.temp_max })}
                      {(s.humidity_min != null || s.humidity_max != null) && <> · <Wind className="inline h-3 w-3" /> {rangoH({ min: s.humidity_min, max: s.humidity_max })}</>}
                    </span>
                  </h2>
                  <p className="text-sm text-slate-600">
                    {s.readings} lecturas
                    {s.min_temp != null && <> · <Thermometer className="inline h-3 w-3" /> mín. {grados(s.min_temp)} · máx. {grados(s.max_temp)}</>}
                    {s.min_humidity != null && <> · <Wind className="inline h-3 w-3" /> mín. {porcentaje(s.min_humidity)} · máx. {porcentaje(s.max_humidity)}</>}
                    {s.out_of_range > 0 && <span className="ml-2 font-medium text-danger-700">{s.out_of_range} fuera de rango</span>}
                    {s.missing > 0 && <span className="ml-2 font-medium text-warning-700">{s.missing} sin tomar</span>}
                  </p>
                </header>
                <div className="relative mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr>
                        <th scope="col" className="w-24 border border-slate-200 bg-slate-50 px-2 py-1 text-left font-medium text-slate-600">Día</th>
                        {s.days.map((d) => <th key={d.day} scope="col" className="border border-slate-200 bg-slate-50 px-1 py-1 font-medium text-slate-600">{d.day}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {(['am', 'pm'] as const).map((sh) => (
                        <tr key={sh}>
                          <th scope="row" className="whitespace-nowrap border border-slate-200 bg-slate-50 px-2 py-1 text-left font-medium text-slate-600">{TURNO[sh]}</th>
                          {s.days.map((d) => (
                            <CeldaSeccion key={d.day} r={d[sh]}
                              onClick={corrige && d[sh] ? () => setEditarSeccion(d[sh]) : undefined} />
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {s.days.some((d) => d.am?.out_of_range || d.pm?.out_of_range) && (
                  <ul className="mt-3 space-y-1 text-xs text-slate-700">
                    {s.days.flatMap((d) => (['am', 'pm'] as const).map((sh) => d[sh]).filter((r): r is SectionEnvReading => !!r?.out_of_range).map((r) => (
                      <li key={r.id}>
                        <span className="font-medium text-danger-700">{formatDate(r.reading_date)} {TURNO[r.shift]}: {grados(r.temperature)} / {porcentaje(r.humidity)}</span>
                        {' '} — {r.action_taken}
                      </li>
                    )))}
                  </ul>
                )}
              </section>
            ))
          )}
          <CorregirSeccionModal reading={editarSeccion} section={sections.data?.find((s) => s.id === editarSeccion?.section_id)} onClose={() => setEditarSeccion(null)} />
        </>
      )}
    </div>
  );
}
