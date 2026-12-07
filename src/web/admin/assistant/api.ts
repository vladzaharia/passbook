import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type AssistantRun,
  AssistantRunSchema,
  AssistantStatusSchema,
  StartRunResponseSchema,
} from '@/shared/contracts/assistant.ts';
import { api } from '../../lib/api.ts';
import { useAskBuddyHidden } from '../../lib/ask-buddy-flag.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { templateKeys } from '../templates/keys.ts';

export const assistantKeys = {
  status: (orgId: string | undefined) => ['assistant', 'status', orgId] as const,
  run: (id: string | undefined) => ['assistant', 'run', id] as const,
};

export const isLive = (status: string | undefined) => status === 'queued' || status === 'running';

export function useAssistantStatus(orgId: string | undefined) {
  return useQuery({
    queryKey: assistantKeys.status(orgId),
    queryFn: ({ signal }) =>
      api.get('/api/v1/assistant/status', AssistantStatusSchema, { query: { orgId }, signal }),
    enabled: Boolean(orgId),
    staleTime: 30_000,
  });
}

/**
 * Whether "Ask Buddy" is offered: the member may author templates and the assistant is not
 * off (platform or org). A paused budget still shows it; the wizard says why Create is off.
 */
export function useDescribeEntry(): { visible: boolean; orgId: string | undefined } {
  const { orgId, membership } = useOrgScope();
  const canAuthor = membership?.capabilities.includes('templates:author') ?? false;
  const status = useAssistantStatus(canAuthor ? orgId : undefined);
  const off =
    !status.data ||
    status.data.reason === 'no_key' ||
    status.data.reason === 'platform_off' ||
    status.data.reason === 'org_off';
  const hidden = useAskBuddyHidden();
  return { visible: canAuthor && !off && !hidden, orgId };
}

export function useStartRun(orgId: string | undefined) {
  return useMutation({
    mutationFn: ({ message, threadId }: { message: string; threadId?: string }) =>
      api.post(
        '/api/v1/assistant/runs',
        StartRunResponseSchema,
        { orgId, target: { kind: 'new' }, message, ...(threadId ? { threadId } : {}) },
        { headers: { 'Idempotency-Key': crypto.randomUUID() } },
      ),
  });
}

/** Polls the run every 1.5 s until it ends. */
export function useRun(runId: string | undefined) {
  return useQuery({
    queryKey: assistantKeys.run(runId),
    queryFn: ({ signal }) =>
      api
        .get(`/api/v1/assistant/runs/${runId}`, AssistantRunSchema, { signal })
        .then((run) => run as AssistantRun),
    enabled: Boolean(runId),
    refetchInterval: (query) => (isLive(query.state.data?.status) ? 1500 : false),
  });
}

export function useStopRun(runId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api
        .post(`/api/v1/assistant/runs/${runId}/cancel`, AssistantRunSchema, {})
        .then((run) => run as AssistantRun),
    onSuccess: (run) => {
      qc.setQueryData(assistantKeys.run(runId), run);
      void qc.invalidateQueries({ queryKey: ['assistant', 'status'] });
    },
  });
}

export function useRunEnded(): () => void {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['assistant', 'status'] });
    void qc.invalidateQueries({ queryKey: templateKeys.all });
  };
}
