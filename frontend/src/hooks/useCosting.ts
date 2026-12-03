import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { costingService, procedureLogService } from '@/services/api';
import type { ExamInput, OverheadInput } from '@/types';

export function useOverheadCosts(page: number, enabled = true) {
  return useQuery({
    queryKey: ['costing', 'overhead', page],
    queryFn: async () => (await costingService.overhead({ page, per_page: 50 })).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCostingSettings() {
  return useQuery({
    queryKey: ['costing', 'settings'],
    queryFn: async () => (await costingService.settings()).data,
  });
}

/** Costos indirectos y volumen cambian el costo de todos los procedimientos. */
function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['costing'] });
    qc.invalidateQueries({ queryKey: ['procedures'] });
  };
}

export function useSaveOverhead(id?: number) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (data: OverheadInput) =>
      (id ? await costingService.updateOverhead(id, data) : await costingService.createOverhead(data)).data,
    onSuccess: invalidate,
  });
}

export function useRemoveOverhead() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (id: number) => {
      await costingService.removeOverhead(id);
    },
    onSuccess: invalidate,
  });
}

export function useUpdateExamVolume() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (volume: number) => (await costingService.updateSettings({ monthly_exam_volume: volume })).data,
    onSuccess: invalidate,
  });
}

export function useExams(procedureId: number, page: number, enabled = true) {
  return useQuery({
    queryKey: ['costing', 'exams', procedureId, page],
    queryFn: async () => (await costingService.exams({ procedure_id: procedureId, page, per_page: 20 })).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Detalle de un examen. `logs` usa /procedure-logs (el auxiliar solo ve los suyos). */
export function useExam(id: number | null, source: 'costing' | 'logs' = 'costing') {
  return useQuery({
    queryKey: [source === 'logs' ? 'procedure-logs' : 'costing', 'exam', id],
    queryFn: async () =>
      (source === 'logs' ? await procedureLogService.get(id as number) : await costingService.exam(id as number)).data,
    enabled: id != null,
  });
}

/** Registrar examen: descuenta inventario, así que también refresca stock, lotes y kardex. */
export function useRegisterExam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: ExamInput) => (await costingService.registerExam(data)).data,
    onSuccess: () => {
      for (const key of [['costing'], ['procedure-logs'], ['procedures'], ['inventory'], ['lots'], ['products'], ['dashboard'], ['alerts']]) {
        qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}
