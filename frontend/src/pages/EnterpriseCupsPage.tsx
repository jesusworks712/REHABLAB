import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, Pencil, Zap } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useSearchParams } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { formatNumber } from '@/lib/format';
import { permissions } from '@/lib/permissions';
import { productService } from '@/services/api';
import { enterpriseService } from '@/services/enterpriseApi';
import type { CupsItem, CupsUpdateInput } from '@/types';

import { SectionSelect } from './PortafolioPage';

/**
 * Exámenes (CUPS) del laboratorio vistos desde Enterprise: los que la importación creó sola
 * quedan «por revisar» hasta que coordinación confirme nombre, sección, controles y receta.
 */
export default function EnterpriseCupsPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const onlyReview = params.get('revisar') === '1';
  const [section, setSection] = useState('');
  const editable = permissions.settings(user?.role);

  const list = useQuery({
    queryKey: ['enterprise', 'cups', onlyReview, section],
    queryFn: async () =>
      (await enterpriseService.cups({ needs_review: onlyReview ? true : undefined, section_id: section ? Number(section) : undefined })).data,
  });
  const sections = useQuery({ queryKey: ['sections'], queryFn: async () => (await productService.sections()).data, staleTime: 300_000 });

  const update = useMutation({
    mutationFn: ({ id, data }: { id: number; data: CupsUpdateInput }) => enterpriseService.updateCups(id, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['enterprise'] }),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const review = useMutation({
    mutationFn: (ids: number[]) => enterpriseService.review(ids),
    onSuccess: ({ data }) => {
      toast.success(`${formatNumber(data.reviewed)} exámenes marcados como revisados`);
      qc.invalidateQueries({ queryKey: ['enterprise'] });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const pending = useMemo(() => (list.data ?? []).filter((c) => c.needs_review), [list.data]);

  const columns: Column<CupsItem>[] = [
    { key: 'cups', header: 'CUPS', sortValue: (r) => r.cups, render: (r) => <span className="font-mono text-xs">{r.cups}</span> },
    {
      key: 'name',
      header: 'Examen',
      sortValue: (r) => r.name,
      render: (r) => (
        <span>
          {r.name} {r.needs_review && <Badge tone="warning">Por revisar</Badge>}
        </span>
      ),
    },
    {
      key: 'section',
      header: 'Sección',
      sortValue: (r) => r.section ?? '',
      render: (r) =>
        editable ? (
          <select
            className="input w-auto py-1 text-xs"
            value={r.section_id ?? ''}
            aria-label={`Sección de ${r.cups}`}
            onChange={(e) => e.target.value && update.mutate({ id: r.id, data: { section_id: Number(e.target.value) } })}
          >
            {r.section_id == null && <option value="">Sin sección</option>}
            {sections.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          r.section ?? '—'
        ),
    },
    {
      key: 'controls',
      header: 'Controles / mes',
      align: 'right',
      sortValue: (r) => r.monthly_controls,
      render: (r) =>
        editable ? (
          <input
            type="number"
            min={0}
            defaultValue={r.monthly_controls}
            className="input w-20 px-2 py-1 text-right tabular-nums"
            aria-label={`Controles por mes de ${r.cups}`}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n >= 0 && n !== r.monthly_controls) update.mutate({ id: r.id, data: { monthly_controls: n } });
            }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <span className="tabular-nums">{formatNumber(r.monthly_controls)}</span>
        ),
    },
    {
      key: 'recipe',
      header: 'Receta',
      sortValue: (r) => (r.has_recipe ? 1 : 0),
      render: (r) =>
        r.has_recipe ? (
          <span className="inline-flex items-center gap-1.5">
            <Badge tone="success">Tiene receta</Badge>
            {editable && (
              <Link to={`/procedimientos/${r.id}/receta`} className="inline-flex items-center rounded p-0.5 text-muted hover:text-primary-700" title="Editar receta">
                <Pencil className="h-3.5 w-3.5" aria-hidden />
              </Link>
            )}
          </span>
        ) : editable ? (
          <Link
            to={`/procedimientos/${r.id}/receta`}
            className="inline-flex items-center gap-1 rounded bg-warning-50 px-2 py-1 text-xs font-medium text-warning-700 hover:bg-warning-100"
          >
            <Zap className="h-3 w-3" aria-hidden /> Crear receta
          </Link>
        ) : (
          <Badge tone="neutral">Sin receta</Badge>
        ),
    },
    ...(editable
      ? [
          {
            key: 'actions',
            header: '',
            render: (r: CupsItem) =>
              r.needs_review ? (
                <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => update.mutate({ id: r.id, data: { reviewed: true } })}>
                  Revisado
                </button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Exámenes (CUPS)"
        description="Catálogo de exámenes que alimenta el PORTAFOLIO. Los que la importación de Enterprise creó sola quedan por revisar: confirma su sección, sus controles por mes y su receta."
        actions={
          editable && pending.length > 0 ? (
            <button type="button" className="btn-secondary" disabled={review.isPending} onClick={() => review.mutate(pending.map((c) => c.id))}>
              <CheckCheck className="h-4 w-4" aria-hidden /> Marcar {formatNumber(pending.length)} como revisados
            </button>
          ) : undefined
        }
      />
      <DataTable
        data={list.data}
        columns={columns}
        rowKey={(r) => r.id}
        loading={list.isLoading}
        pageSize={25}
        searchText={(r) => `${r.cups} ${r.name}`}
        searchPlaceholder="Buscar CUPS o examen…"
        emptyMessage={onlyReview ? 'No hay exámenes por revisar' : 'No hay exámenes'}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <SectionSelect value={section} onChange={setSection} />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={onlyReview} onChange={(e) => setParams(e.target.checked ? { revisar: '1' } : {})} />
              Solo por revisar
            </label>
          </div>
        }
      />
    </div>
  );
}
