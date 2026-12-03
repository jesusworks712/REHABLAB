import { useState } from 'react';
import clsx from 'clsx';

import ChartFrame from '@/components/charts/ChartFrame';
import CostDistributionChart, { CostDistributionTable } from '@/components/charts/CostDistributionChart';
import DataTable from '@/components/ui/DataTable';
import type { Column } from '@/components/ui/DataTable';
import { useCostDistribution, useTopProcedures } from '@/hooks/useAlerts';
import { formatCOP, formatNumber } from '@/lib/format';
import { MarginBadge } from '@/lib/margins';
import type { TopProcedure } from '@/types';

/** Top procedimientos del mes + distribución de costos del que se seleccione. */
export default function TopProceduresPanel({ finance, monthName }: { finance: boolean; monthName: string }) {
  const top = useTopProcedures();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // Por defecto, el más realizado
  const activeId = selectedId ?? top.data?.[0]?.procedure_id ?? null;
  const selected = top.data?.find((p) => p.procedure_id === activeId);
  const distribution = useCostDistribution(activeId);

  const columns: Column<TopProcedure>[] = [
    {
      key: 'proc',
      header: 'Procedimiento',
      render: (p) => (
        <div className="min-w-[10rem]">
          <p className={clsx('font-medium', p.procedure_id === activeId ? 'text-primary-700' : 'text-slate-900')}>
            <span className="mr-1 font-mono text-xs text-slate-500">{p.cups_code}</span>
            {p.procedure_name}
          </p>
        </div>
      ),
    },
    { key: 'exams', header: 'Exámenes', align: 'right', render: (p) => <span className="tabular-nums">{formatNumber(p.exams)}</span> },
    {
      key: 'cost',
      header: 'Costo promedio',
      align: 'right',
      hideOnMobile: true,
      render: (p) => <span className="tabular-nums">{formatCOP(p.exams ? p.cost / p.exams : null)}</span>,
    },
    ...(finance
      ? [{ key: 'margin', header: 'Margen', align: 'right' as const, render: (p: TopProcedure) => (p.margin_percentage == null ? <span className="text-xs text-slate-400">Sin tarifa</span> : <MarginBadge pct={p.margin_percentage} />) }]
      : []),
  ];

  return (
    <div className="grid gap-6 xl:grid-cols-2 [&>*]:min-w-0">
      <section>
        <div className="mb-3">
          <h2 className="text-base font-semibold text-slate-900">Top procedimientos del mes</h2>
          <p className="text-xs text-slate-500">Los más realizados en {monthName}. Haz clic en uno para ver de qué se compone su costo.</p>
        </div>
        <DataTable
          data={top.data}
          columns={columns}
          rowKey={(p) => p.procedure_id}
          loading={top.isLoading}
          onRowClick={(p) => setSelectedId(p.procedure_id)}
          rowClassName={(p) => (p.procedure_id === activeId ? 'bg-primary-50' : undefined)}
          emptyMessage="Aún no se han registrado exámenes este mes."
          pageSize={8}
        />
      </section>

      <ChartFrame
        title={selected ? `Distribución de costos — ${selected.cups_code}` : 'Distribución de costos'}
        description={
          distribution.data
            ? distribution.data.source === 'real'
              ? `${selected?.procedure_name ?? ''}: promedio real de ${distribution.data.exams} exámenes registrados`
              : `${selected?.procedure_name ?? ''}: estimado con la receta y los costos actuales`
            : 'Insumos, mano de obra e indirectos por examen'
        }
        loading={activeId != null && distribution.isLoading}
        empty={activeId == null || (!!distribution.data && distribution.data.direct + distribution.data.labor + distribution.data.overhead === 0)}
        emptyMessage={activeId == null ? 'Selecciona un procedimiento del top para ver su distribución.' : 'Este procedimiento aún no tiene costos.'}
        table={distribution.data ? <CostDistributionTable data={distribution.data} /> : null}
      >
        {distribution.data && <CostDistributionChart data={distribution.data} />}
      </ChartFrame>
    </div>
  );
}
