import { Plus } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import PageHeader from '@/components/ui/PageHeader';
import SearchInput from '@/components/ui/SearchInput';
import SelectField from '@/components/ui/SelectField';
import { useAuth } from '@/hooks/useAuth';
import { useContracts } from '@/hooks/useContracts';
import { CONTRACT_STATUS, ContractStatusBadge } from '@/lib/contracts';
import { formatDate } from '@/lib/format';
import { MarginBadge } from '@/lib/margins';
import { permissions } from '@/lib/permissions';
import type { ContractListItem, ContractStatus } from '@/types';

export default function ContractListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const finance = permissions.viewFinance(user?.role);
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const status = (params.get('estado') ?? '') as ContractStatus | '';
  const page = Number(params.get('pagina') ?? '1') || 1;

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('pagina' in changes)) next.delete('pagina');
    setParams(next, { replace: true });
  };

  const contracts = useContracts({ search: search || undefined, status: status || undefined, page });

  const columns: Column<ContractListItem>[] = [
    {
      key: 'entity',
      header: 'EPS / aseguradora',
      sortValue: (c) => c.entity_name,
      render: (c) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{c.entity_name}</p>
          <p className="text-xs text-slate-500">{[c.entity_nit && `NIT ${c.entity_nit}`, c.contract_number && `Contrato ${c.contract_number}`].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    {
      key: 'valid',
      header: 'Vigencia',
      sortValue: (c) => c.start_date,
      render: (c) => (
        <span className="whitespace-nowrap">
          {formatDate(c.start_date)} – {c.end_date ? formatDate(c.end_date) : 'sin fecha de fin'}
        </span>
      ),
    },
    { key: 'status', header: 'Estado', sortValue: (c) => c.status, render: (c) => <ContractStatusBadge status={c.status} /> },
    { key: 'rates', header: 'Proc. con tarifa', align: 'center', sortValue: (c) => c.rates_count, render: (c) => <span className="tabular-nums">{c.rates_count}</span> },
    ...(finance
      ? [
          {
            key: 'margin',
            header: 'Margen promedio',
            align: 'right' as const,
            sortValue: (c: ContractListItem) => c.margin_percentage,
            render: (c: ContractListItem) => (
              <span title={c.exams_count ? `${c.exams_count} exámenes registrados` : 'Sin exámenes registrados'}>
                <MarginBadge pct={c.margin_percentage} />
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Contratos"
        description="EPS y aseguradoras, sus tarifas pactadas y la rentabilidad real de cada una"
        actions={
          permissions.editContracts(user?.role) && (
            <Link to="/contratos/nuevo" className="btn-primary">
              <Plus className="h-4 w-4" aria-hidden /> Nuevo contrato
            </Link>
          )
        }
      />
      <DataTable
        data={contracts.data?.data}
        columns={columns}
        rowKey={(c) => c.id}
        loading={contracts.isFetching}
        onRowClick={(c) => navigate(`/contratos/${c.id}`)}
        emptyMessage={search || status ? 'Ningún contrato coincide con los filtros' : 'Aún no hay contratos registrados'}
        pagination={{
          page,
          pages: contracts.data?.pages ?? 1,
          total: contracts.data?.total ?? 0,
          onPageChange: (p) => update({ pagina: p > 1 ? String(p) : null }),
        }}
        toolbar={
          <>
            <div className="sm:w-72">
              <SearchInput value={search} onChange={(v) => update({ q: v || null })} placeholder="Buscar por EPS, NIT o número…" label="Buscar contratos" />
            </div>
            <SelectField
              aria-label="Filtrar por estado"
              className="sm:w-48"
              value={status}
              onChange={(v) => update({ estado: v || null })}
              placeholder="Todos los estados"
              options={(Object.keys(CONTRACT_STATUS) as ContractStatus[]).map((s) => ({ value: s, label: CONTRACT_STATUS[s].label }))}
            />
          </>
        }
      />
    </>
  );
}
