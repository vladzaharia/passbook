import { useQuery } from '@tanstack/react-query';
import { AssistantBudgetSchema } from '@/shared/contracts/assistant.ts';
import { useSettings } from '@/web/admin/settings/queries.ts';
import { api } from '@/web/lib/api.ts';

/** The budget re-reads after any platform settings save (the cap or the kill switch). */
export function useAssistantBudget() {
  const revision = useSettings('platform').data?.configRevision;
  return useQuery({
    queryKey: ['assistant', 'budget', revision ?? 0],
    queryFn: ({ signal }) =>
      api.get('/api/v1/platform/assistant/budget', AssistantBudgetSchema, { signal }),
  });
}
