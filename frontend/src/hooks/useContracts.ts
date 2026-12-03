import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { contractService } from '@/services/api';
import type { ContractInput, ContractStatus } from '@/types';

export function useContracts(params: { search?: string; status?: ContractStatus; page?: number }) {
  return useQuery({
    queryKey: ['contracts', 'list', params],
    queryFn: async () => (await contractService.list({ ...params, per_page: 25 })).data,
    placeholderData: keepPreviousData,
  });
}

export function useContract(id: number | undefined) {
  return useQuery({
    queryKey: ['contracts', 'detail', id ?? 0],
    queryFn: async () => (await contractService.get(id as number)).data,
    enabled: !!id,
  });
}

interface Range {
  fecha_inicio?: string;
  fecha_fin?: string;
}

export function useContractProfitability(id: number, range: Range, enabled = true) {
  return useQuery({
    queryKey: ['contracts', 'profitability', id, range],
    queryFn: async () => (await contractService.profitability(id, range)).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useContractExams(id: number, range: Range, page: number, enabled = true) {
  return useQuery({
    queryKey: ['contracts', 'exams', id, range, page],
    queryFn: async () => (await contractService.exams(id, { ...range, page, per_page: 20 })).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useContractTrend(id: number, meses: number, enabled = true) {
  return useQuery({
    queryKey: ['contracts', 'trend', id, meses],
    queryFn: async () => (await contractService.trend(id, meses)).data,
    enabled,
  });
}

/** Contratos y tarifas afectan márgenes del dashboard y la comparación del costeo. */
function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const key of [['contracts'], ['dashboard'], ['procedures', 'cost']]) qc.invalidateQueries({ queryKey: key });
  };
}

export function useSaveContract(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (data: ContractInput) =>
      (id ? await contractService.update(id, data) : await contractService.create(data)).data,
    onSuccess: invalidate,
  });
}

export function useAddRate(contractId: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (data: { procedure_id: number; agreed_rate: number; notes: string | null }) =>
      (await contractService.addRate(contractId, data)).data,
    onSuccess: invalidate,
  });
}

export function useUpdateRate() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ id, agreed_rate, notes }: { id: number; agreed_rate: number; notes: string | null }) =>
      (await contractService.updateRate(id, { agreed_rate, notes })).data,
    onSuccess: invalidate,
  });
}

export function useRemoveRate() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (id: number) => {
      await contractService.removeRate(id);
    },
    onSuccess: invalidate,
  });
}
