'use client';
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { errorText } from './api';

/** Mutation with Arabic toasts and query invalidation. */
export function useAction<TVars, TRes = unknown>(fn: (v: TVars) => Promise<TRes>, opts: { invalidate?: QueryKey[]; success?: string | false; onSuccess?: (r: TRes) => void } = {}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (r) => {
      for (const k of opts.invalidate ?? []) await qc.invalidateQueries({ queryKey: k });
      if (opts.success !== false) toast.success(opts.success ?? t('common.saved'));
      opts.onSuccess?.(r);
    },
    onError: (e) => { toast.error(errorText(e, t)); },
  });
}
