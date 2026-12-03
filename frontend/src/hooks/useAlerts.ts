import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { alertService, dashboardService } from '@/services/api';
import type { AlertListParams } from '@/types';

export function useAlerts(params: AlertListParams) {
  return useQuery({
    queryKey: ['alerts', 'list', params],
    queryFn: async () => (await alertService.list(params)).data,
    placeholderData: keepPreviousData,
  });
}

/** Número de alertas activas (para el contador del menú). */
export function useActiveAlertCount(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['alerts', 'summary'],
    queryFn: async () => (await alertService.summary()).data.total,
    refetchInterval: 5 * 60 * 1000,
  });
}

export function useGenerateAlerts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await alertService.generate()).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alerts'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useResolveAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, notas }: { id: number; notas: string }) => (await alertService.resolve(id, notas)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alerts'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useTopProcedures() {
  return useQuery({
    queryKey: ['dashboard', 'top-procedures'],
    queryFn: async () => (await dashboardService.topProcedures(8)).data,
    staleTime: 60_000,
  });
}

export function useCostDistribution(procedureId: number | null) {
  return useQuery({
    queryKey: ['dashboard', 'cost-distribution', procedureId],
    queryFn: async () => (await dashboardService.costDistribution(procedureId as number)).data,
    enabled: procedureId != null,
  });
}

export function useDashboardOverview() {
  return useQuery({
    queryKey: ['dashboard', 'overview'],
    queryFn: async () => (await dashboardService.overview()).data,
    staleTime: 60_000,
  });
}
