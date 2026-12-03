import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import MonthPicker, { currentMonth, splitMonth } from '@/components/ui/MonthPicker';
import PageHeader from '@/components/ui/PageHeader';
import { getErrorMessage } from '@/lib/errors';
import { formatNumber } from '@/lib/format';
import { kardexService } from '@/services/labApi';
import type { KardexReconRow } from '@/types';

const STATUS: Record<KardexReconRow['status'], { label: string; tone: BadgeTone }> = {
  coincide: { label: 'Coincide', tone: 'success' },
  diferencia: { label: 'Diferencia', tone: 'warning' },
  sin_kardex: { label: 'Sin Kardex', tone: 'neutral' },
};

/** Resumen para coordinación: bacteriólogos y Kardex del mes contra las salidas del sistema. */
export default function KardexOverviewPage() {
  const [month, setMonth] = useState(currentMonth());
  const [year, m] = splitMonth(month);
  const bacts = useQuery({ queryKey: ['kardex', 'bacteriologists'], queryFn: async () => (await kardexService.bacteriologists()).data });
  const recon = useQuery({
    queryKey: ['kardex', 'recon', month],
    queryFn: async () => (await kardexService.reconciliation(year, m)).data,
  });

  const columns: Column<KardexReconRow>[] = [
    {
      key: 'product',
      header: 'Producto',
      sortValue: (r) => r.product_name,
      render: (r) => (
        <div className="min-w-[12rem]">
          <p className="font-medium text-slate-900">{r.product_name}</p>
          <p className="text-xs text-slate-500">{[r.section, r.unit].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    { key: 'ing', header: 'Ingresos Kardex', align: 'right', render: (r) => <span className="tabular-nums">{formatNumber(r.kardex_ingreso)}</span> },
    { key: 'sal', header: 'Salidas Kardex', align: 'right', sortValue: (r) => r.kardex_salida, render: (r) => <span className="tabular-nums">{formatNumber(r.kardex_salida)}</span> },
    { key: 'sys', header: 'Salidas del sistema', align: 'right', sortValue: (r) => r.system_salidas, render: (r) => <span className="tabular-nums">{formatNumber(r.system_salidas)}</span> },
    {
      key: 'diff',
      header: 'Diferencia',
      align: 'right',
      sortValue: (r) => Math.abs(r.difference),
      render: (r) => <span className={r.difference ? 'font-semibold tabular-nums text-warning-700' : 'tabular-nums'}>{formatNumber(r.difference)}</span>,
    },
    { key: 'status', header: 'Estado', sortValue: (r) => r.status, render: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
    {
      key: 'by',
      header: 'Por bacteriólogo',
      hideOnMobile: true,
      render: (r) => (
        <ul className="space-y-0.5 text-xs text-slate-600">
          {r.by_user.map((u) => (
            <li key={u.user_id}>
              {u.full_name}: −{formatNumber(u.salida)}
              {u.ingreso ? ` / +${formatNumber(u.ingreso)}` : ''}
            </li>
          ))}
        </ul>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Kardex por bacteriólogo" description="Supervisión del Kardex personal y comparación con las salidas registradas en el sistema." />
      <MonthPicker value={month} onChange={setMonth} max={currentMonth()} />

      <div className="card p-4">
        <h2 className="mb-3 font-semibold text-slate-900">Bacteriólogos</h2>
        {bacts.isLoading && <p className="text-sm text-slate-500">Cargando…</p>}
        {bacts.data && !bacts.data.length && <p className="text-sm text-slate-500">No hay usuarios con rol bacteriólogo. Créalos en Administración › Usuarios.</p>}
        <ul className="divide-y divide-slate-100">
          {(bacts.data ?? []).map((b) => (
            <li key={b.id}>
              <Link to={`/kardex?usuario=${b.id}`} className="flex items-center gap-3 px-2 py-2.5 hover:bg-slate-50">
                <div className="flex-1">
                  <p className="font-medium text-slate-900">
                    {b.full_name} {!b.is_active && <Badge tone="neutral">Inactivo</Badge>}
                  </p>
                  <p className="text-xs text-slate-500">{b.sections.map((s) => s.name).join(', ') || 'Sin secciones asignadas'}</p>
                </div>
                <span className="text-sm text-primary-700">Ver Kardex</span>
                <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </div>

      <div className="card p-4">
        <div className="mb-3">
          <h2 className="font-semibold text-slate-900">Kardex vs. sistema · {recon.data?.label ?? ''}</h2>
          {recon.data && (
            <p className="text-sm text-slate-500">
              {recon.data.summary.products} productos · {recon.data.summary.with_difference} con diferencia · {recon.data.summary.without_kardex} sin Kardex. {recon.data.note}
            </p>
          )}
        </div>
        {recon.isError && <p className="text-sm text-danger-700">{getErrorMessage(recon.error)}</p>}
        <DataTable
          data={recon.data?.rows}
          columns={columns}
          rowKey={(r) => r.product_id}
          loading={recon.isLoading}
          emptyMessage="Sin consumos ni registros de Kardex este mes"
          searchText={(r) => `${r.product_name} ${r.section ?? ''}`}
        />
      </div>
    </div>
  );
}
