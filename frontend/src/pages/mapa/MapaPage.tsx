import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Activity, GitFork, ShieldCheck } from 'lucide-react';
import '@xyflow/react/dist/style.css';

import FiltrosMapa from '@/components/mapa/FiltrosMapa';
import type { FiltrosValue, Periodo } from '@/components/mapa/FiltrosMapa';
import MapaActividad from '@/components/mapa/MapaActividad';
import MapaRoles from '@/components/mapa/MapaRoles';
import PageHeader from '@/components/ui/PageHeader';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { useSections } from '@/hooks/useProducts';
import { formatDateTime, todayBogota } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { mapaService } from '@/services/mapaApi';

type Tab = 'roles' | 'actividad';
const DIAS: Record<Periodo, number> = { hoy: 0, '7d': 6, '30d': 29 };

function rango(periodo: Periodo): { desde: string; hasta: string } {
  const hasta = todayBogota();
  const d = new Date(`${hasta}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - DIAS[periodo]);
  return { desde: d.toISOString().slice(0, 10), hasta };
}

export default function MapaPage() {
  const { user } = useAuth();
  const puedeVerPersonas = permissions.mapPersons(user?.role);
  const [tab, setTab] = useState<Tab>('roles');
  const [filtros, setFiltros] = useState<FiltrosValue>({ periodo: '7d', seccion: '', tipo: '', agrupar: 'rol', enVivo: false });
  const { data: secciones = [] } = useSections();

  const roles = useQuery({ queryKey: ['mapa', 'roles'], queryFn: async () => (await mapaService.roles()).data, staleTime: 5 * 60_000 });
  const actividad = useQuery({
    queryKey: ['mapa', 'actividad', filtros.periodo, filtros.seccion, filtros.tipo, filtros.agrupar],
    queryFn: async () =>
      (
        await mapaService.actividad({
          ...rango(filtros.periodo),
          seccion: filtros.seccion ? Number(filtros.seccion) : undefined,
          tipo: filtros.tipo || undefined,
          agrupar: puedeVerPersonas ? filtros.agrupar : 'rol',
        })
      ).data,
    enabled: tab === 'actividad',
    refetchInterval: filtros.enVivo ? 5000 : false,
    placeholderData: keepPreviousData,
  });

  const tabs: { id: Tab; label: string; icon: typeof GitFork }[] = [
    { id: 'roles', label: 'Roles y flujos', icon: GitFork },
    { id: 'actividad', label: 'Actividad', icon: Activity },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Mapa del sistema"
        description="Cómo se relacionan los roles del laboratorio y cómo fluye el trabajo entre ellos. No mide la productividad de nadie."
      />

      <div className="flex gap-2" role="tablist" aria-label="Capas del mapa">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={clsx(
              'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium',
              tab === t.id ? 'bg-primary-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50',
            )}
          >
            <t.icon className="h-4 w-4" aria-hidden /> {t.label}
          </button>
        ))}
      </div>

      {roles.isLoading || !roles.data ? (
        <PageSkeleton label="Cargando mapa…" />
      ) : tab === 'roles' ? (
        <MapaRoles data={roles.data} />
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <FiltrosMapa
              value={filtros}
              onChange={setFiltros}
              secciones={secciones}
              eventos={roles.data.eventos}
              puedeVerPersonas={puedeVerPersonas}
              onRefresh={() => actividad.refetch()}
              refreshing={actividad.isFetching}
            />
            <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
              {puedeVerPersonas
                ? 'Por persona solo lo ven administración y auditoría.'
                : user?.role === 'auxiliar'
                  ? 'Ves solo los flujos en los que participa bodega, agrupados por rol.'
                  : 'La actividad se muestra agrupada por rol, sin nombres de personas.'}
              {actividad.data && <span>· Actualizado {formatDateTime(actividad.data.generado_en)}</span>}
            </p>
          </div>
          {actividad.isLoading || !actividad.data ? (
            <PageSkeleton label="Cargando actividad…" />
          ) : actividad.isError ? (
            <p className="text-sm text-danger-700">No se pudo cargar la actividad.</p>
          ) : (
            <MapaActividad data={actividad.data} roles={roles.data.roles} eventos={roles.data.eventos} enVivo={filtros.enVivo} />
          )}
        </div>
      )}
    </div>
  );
}
