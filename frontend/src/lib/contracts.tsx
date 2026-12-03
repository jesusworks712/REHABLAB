import Badge from '@/components/ui/Badge';
import type { BadgeTone } from '@/components/ui/Badge';
import type { ContractStatus } from '@/types';

export const CONTRACT_STATUS: Record<ContractStatus, { label: string; tone: BadgeTone }> = {
  activo: { label: 'Activo', tone: 'success' },
  suspendido: { label: 'Suspendido', tone: 'warning' },
  vencido: { label: 'Vencido', tone: 'danger' },
  terminado: { label: 'Terminado', tone: 'neutral' },
};

export function ContractStatusBadge({ status }: { status: ContractStatus }) {
  const { label, tone } = CONTRACT_STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}
