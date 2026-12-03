import { useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSearchParams } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import Modal from '@/components/ui/Modal';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { useAudit, useAuditUsers } from '@/hooks/usePurchasing';
import { blobErrorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { AUDIT_SCOPE } from '@/lib/permissions';
import { AUDIT_ACTIONS, AUDIT_CATEGORIES, fieldLabel } from '@/lib/purchasing';
import { auditService } from '@/services/api';
import type { AuditCategory, AuditEntry, AuditParams } from '@/types';

const ALL_CATEGORIES = Object.keys(AUDIT_CATEGORIES) as AuditCategory[];

export default function AuditLogPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const category = (params.get('categoria') ?? '') as AuditCategory | '';
  const userId = params.get('usuario') ?? '';
  const from = params.get('desde') ?? '';
  const to = params.get('hasta') ?? '';
  const entityType = params.get('entity_type') ?? '';
  const entityId = params.get('entity_id') ?? '';
  const entityLabel = params.get('label') ?? '';
  const page = Number(params.get('pagina') ?? '1') || 1;
  const [selected, setSelected] = useState<AuditEntry | null>(null);
  const [exporting, setExporting] = useState(false);
  const debouncedQ = useDebounce(q, 350);

  const scope = user ? AUDIT_SCOPE[user.role] : undefined;
  const categories = scope === 'all' ? ALL_CATEGORIES : (scope ?? []);
  const fullAccess = scope === 'all';

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('pagina' in changes)) next.delete('pagina');
    setParams(next, { replace: true });
  };

  const filters: AuditParams = {
    q: debouncedQ.trim() || undefined,
    category: category || undefined,
    user_id: userId || undefined,
    fecha_inicio: from || undefined,
    fecha_fin: to || undefined,
    entity_type: entityType || undefined,
    entity_id: entityId || undefined,
  };
  const audit = useAudit({ ...filters, page, per_page: 50 });
  const users = useAuditUsers();

  const exportExcel = async () => {
    setExporting(true);
    try {
      const name = await auditService.export(filters);
      toast.success(`Descargado: ${name}`);
    } catch (error) {
      toast.error(await blobErrorMessage(error, 'No se pudo exportar la auditoría'));
    } finally {
      setExporting(false);
    }
  };

  const columns: Column<AuditEntry>[] = [
    { key: 'date', header: 'Fecha y hora', render: (e) => <span className="whitespace-nowrap tabular-nums">{formatDateTime(e.created_at)}</span> },
    {
      key: 'user',
      header: 'Usuario',
      render: (e) => (
        <div className="min-w-[9rem]">
          <p className="text-slate-900">{e.user_name ?? 'Sistema'}</p>
          {e.user_email && <p className="text-xs text-slate-500">{e.user_email}</p>}
        </div>
      ),
    },
    { key: 'action', header: 'Acción', render: (e) => <span className="whitespace-nowrap">{AUDIT_ACTIONS[e.action] ?? e.action}</span> },
    { key: 'description', header: 'Descripción', render: (e) => <p className="min-w-[18rem] max-w-xl text-slate-700">{e.description}</p> },
    {
      key: 'entity',
      header: 'Entidad',
      hideOnMobile: true,
      render: (e) => <Badge tone="neutral">{e.category ? AUDIT_CATEGORIES[e.category] : e.entity_type}</Badge>,
    },
  ];

  return (
    <>
      <PageHeader
        title="Auditoría"
        description={
          fullAccess
            ? 'Todas las acciones del sistema (Resolución 3100 de 2019)'
            : `Tu rol ve la auditoría de: ${categories.map((c) => AUDIT_CATEGORIES[c]).join(' y ')}`
        }
        actions={
          <button type="button" className="btn-secondary" onClick={exportExcel} disabled={exporting}>
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />} Exportar a Excel
          </button>
        }
      />

      {entityType && entityId && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-primary-200 bg-primary-50 px-4 py-2 text-sm text-primary-800">
          Historial de <span className="font-semibold">{entityLabel || `${entityType} #${entityId}`}</span>
          <button type="button" className="ml-auto inline-flex items-center gap-1 text-primary-700 hover:underline" onClick={() => update({ entity_type: null, entity_id: null, label: null })}>
            <X className="h-4 w-4" aria-hidden /> Quitar filtro
          </button>
        </div>
      )}

      <DataTable
        data={audit.data?.data}
        columns={columns}
        rowKey={(e) => e.id}
        loading={audit.isFetching}
        onRowClick={setSelected}
        emptyMessage="No hay acciones registradas con estos filtros"
        pagination={{
          page,
          pages: audit.data?.pages ?? 1,
          total: audit.data?.total ?? 0,
          onPageChange: (p) => update({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <>
            <div className="sm:w-80">
              <SearchInput value={q} onChange={(v) => update({ q: v || null })} placeholder="Buscar: pedido, recepción, hemograma…" label="Buscar en la descripción" />
            </div>
            {categories.length > 1 && (
              <SelectField
                aria-label="Tipo de acción"
                className="sm:w-48"
                value={category}
                onChange={(v) => update({ categoria: v || null })}
                placeholder={fullAccess ? 'Todas las áreas' : 'Todo lo que puedo ver'}
                options={categories.map((c) => ({ value: c, label: AUDIT_CATEGORIES[c] }))}
              />
            )}
            <SelectField
              aria-label="Usuario"
              className="sm:w-56"
              value={userId}
              onChange={(v) => update({ usuario: v || null })}
              placeholder="Todos los usuarios"
              options={(users.data ?? []).map((u) => ({ value: u.id, label: u.full_name }))}
            />
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Desde
              <input type="date" className="input w-40" value={from} max={to || undefined} onChange={(e) => update({ desde: e.target.value || null })} />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Hasta
              <input type="date" className="input w-40" value={to} min={from || undefined} onChange={(e) => update({ hasta: e.target.value || null })} />
            </label>
          </>
        }
      />
      <p className="mt-2 text-xs text-slate-500">El Excel usa los mismos filtros; sin fechas, exporta los últimos 30 días.</p>

      <AuditDetailModal entry={selected} onClose={() => setSelected(null)} />
    </>
  );
}

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'number') return value.toLocaleString('es-CO', { maximumFractionDigits: 2 });
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split('-').reverse().join('/');
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value);
    return value;
  }
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v !== 'object' || v === null)) return value.map(display).join(', ');
    return value.map((v) => display(v)).join(' · ');
  }
  // Objeto: "clave: valor" en una línea por campo
  return Object.entries(value as Record<string, unknown>)
    .map(([k, v]) => `${fieldLabel(k)}: ${display(v)}`)
    .join('; ');
}

/** Detalle legible: tabla "antes / después" en vez de JSON crudo. */
function AuditDetailModal({ entry, onClose }: { entry: AuditEntry | null; onClose: () => void }) {
  const old = entry?.old_values ?? {};
  const nuevo = entry?.new_values ?? {};
  const keys = Array.from(new Set([...Object.keys(old), ...Object.keys(nuevo)]));
  const hasOld = Object.keys(old).length > 0;

  return (
    <Modal open={!!entry} onClose={onClose} title={entry ? AUDIT_ACTIONS[entry.action] ?? entry.action : ''} description={entry ? formatDateTime(entry.created_at) : undefined} size="lg">
      {entry && (
        <div className="space-y-4 text-sm">
          <p className="text-slate-800">{entry.description}</p>
          <dl className="grid gap-x-6 gap-y-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-slate-500">Usuario</dt>
              <dd>{entry.user_name ?? 'Sistema'}{entry.user_email && <span className="text-slate-500"> · {entry.user_email}</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Área / registro</dt>
              <dd>
                {entry.category ? AUDIT_CATEGORIES[entry.category] : entry.entity_type}
                {entry.entity_id && <span className="text-slate-500"> · #{entry.entity_id}</span>}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Dirección IP</dt>
              <dd>{entry.ip_address ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Navegador</dt>
              <dd className="truncate" title={entry.user_agent ?? undefined}>{entry.user_agent ?? '—'}</dd>
            </div>
          </dl>
          {keys.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Campo</th>
                    {hasOld && <th className="px-3 py-2 text-left">Antes</th>}
                    <th className="px-3 py-2 text-left">{hasOld ? 'Después' : 'Valor'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top">
                  {keys.map((k) => {
                    const changed = hasOld && k in old && k in nuevo && display(old[k]) !== display(nuevo[k]);
                    return (
                      <tr key={k} className={changed ? 'bg-warning-50/60' : undefined}>
                        <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700">{fieldLabel(k)}</td>
                        {hasOld && <td className="px-3 py-2 text-slate-600">{k in old ? display(old[k]) : '—'}</td>}
                        <td className="px-3 py-2 text-slate-900">{k in nuevo ? display(nuevo[k]) : hasOld ? '(eliminado)' : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
