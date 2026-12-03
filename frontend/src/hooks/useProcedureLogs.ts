import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { managementReportService, procedureLogService } from '@/services/api';
import type { ExamHistoryParams, ProcedureLogInput } from '@/types';

export function useExamPreview(params: {
  procedure_id: number | null;
  contract_id: number | null;
  quantity: number;
  performed_at: string | null;
}) {
  const { procedure_id } = params;
  return useQuery({
    queryKey: ['procedure-logs', 'preview', params],
    queryFn: async () => (await procedureLogService.preview({ ...params, procedure_id: procedure_id as number })).data,
    enabled: procedure_id != null && params.quantity >= 1,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** Registra uno o varios exámenes. Descuenta inventario: refresca stock, lotes, alertas y tableros. */
export function useRegisterExams() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: ProcedureLogInput) =>
      (data.quantity > 1 ? await procedureLogService.batch(data) : await procedureLogService.create(data)).data,
    onSuccess: () => {
      for (const key of [['procedure-logs'], ['costing'], ['procedures'], ['inventory'], ['lots'], ['products'], ['dashboard'], ['alerts'], ['reports']]) {
        qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export function useExamHistory(params: ExamHistoryParams) {
  return useQuery({
    queryKey: ['procedure-logs', 'list', params],
    queryFn: async () => (await procedureLogService.list(params)).data,
    placeholderData: keepPreviousData,
  });
}

// --- Reportes gerenciales ---

type Params = Record<string, string | number | undefined>;

export function useProductionReport(params: Params, enabled: boolean) {
  return useQuery({
    queryKey: ['reports', 'production', params],
    queryFn: async () => (await managementReportService.production(params)).data,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useEpsReport(params: Params, enabled: boolean) {
  return useQuery({
    queryKey: ['reports', 'eps', params],
    queryFn: async () => (await managementReportService.epsProfitability(params)).data,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useMonthlyComparison(months: string[], enabled: boolean) {
  return useQuery({
    queryKey: ['reports', 'monthly', months],
    queryFn: async () => (await managementReportService.monthlyComparison(months)).data,
    enabled: enabled && months.length >= 2,
    placeholderData: keepPreviousData,
  });
}

export function useSupplyConsumption(params: Params, enabled: boolean) {
  return useQuery({
    queryKey: ['reports', 'supply', params],
    queryFn: async () => (await managementReportService.supplyConsumption(params)).data,
    enabled,
    placeholderData: keepPreviousData,
  });
}
