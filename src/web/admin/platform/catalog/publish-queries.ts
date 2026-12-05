import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { CatalogDiffSchema } from '@/shared/contracts/catalog-drafts.ts';
import {
  CatalogImpactSchema,
  CatalogPublishHoldSchema,
  type CatalogPublishStatus,
  CatalogPublishStatusSchema,
  type PublishCatalog,
  PublishResultSchema,
} from '@/shared/contracts/catalog-publish.ts';
import { api } from '@/web/lib/api.ts';
import { isApiError } from '@/web/lib/errors.ts';
import type { Operation } from '@/web/ui/operation/index.ts';
import { catalogKeys } from './queries.ts';

export type CatalogDiff = z.infer<typeof CatalogDiffSchema>;

const BASE = '/api/v1/platform/catalog/versions';

export const publishKeys = {
  status: (id: number) => ['platform', 'catalog', 'publish-status', id] as const,
  hold: (id: number) => ['platform', 'catalog', 'publish-hold', id] as const,
};

/** What publishing would turn on, up, down or off, per plan and gate. */
export function usePublishImpact(version: number, enabled: boolean) {
  return useQuery({
    queryKey: [...catalogKeys.diff(version), 'impact'],
    queryFn: ({ signal }) => api.get(`${BASE}/${version}/impact`, CatalogImpactSchema, { signal }),
    enabled,
    gcTime: 0,
  });
}

/** The newest hold of the version; a version never held answers 404, which is no hold. */
export function usePublishHold(version: number) {
  return useQuery({
    queryKey: publishKeys.hold(version),
    queryFn: async ({ signal }) => {
      try {
        return await api.get(`${BASE}/${version}/publish-hold`, CatalogPublishHoldSchema, {
          signal,
        });
      } catch (cause) {
        if (isApiError(cause) && cause.code === 'CATALOG_HOLD_NOT_FOUND') return null;
        throw cause;
      }
    },
  });
}

export function useCancelHold(version: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post(`${BASE}/${version}/publish/cancel`, CatalogPublishHoldSchema, {}),
    onSuccess: (hold) => {
      client.setQueryData(publishKeys.hold(version), hold);
      void client.invalidateQueries({ queryKey: catalogKeys.all });
    },
  });
}

/** What a publish would change against the current version. */
export function usePublishDiff(version: number, enabled: boolean) {
  return useQuery({
    queryKey: [...catalogKeys.diff(version), 'current'],
    queryFn: ({ signal }) =>
      api.get(`${BASE}/${version}/diff`, CatalogDiffSchema, {
        query: { against: 'current' },
        signal,
      }),
    enabled,
    gcTime: 0,
  });
}

/** Starts the publish, or resumes a failed one: the same call. A publish that raises a gate answers with its hold. */
export function usePublish(version: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PublishCatalog) =>
      api.post(`${BASE}/${version}/publish`, PublishResultSchema, body),
    onSuccess: (result) =>
      'held' in result
        ? client.setQueryData(publishKeys.hold(version), result)
        : client.setQueryData(publishKeys.status(version), result),
  });
}

/** Progress of the latest run, every second while it runs. */
export function usePublishStatus(version: number, enabled: boolean) {
  return useQuery({
    queryKey: publishKeys.status(version),
    queryFn: ({ signal }) =>
      api.get(`${BASE}/${version}/publish-status`, CatalogPublishStatusSchema, { signal }),
    enabled,
    // A failed read stops the polling; Retry reads again and the polling resumes with it.
    refetchInterval: (q) =>
      q.state.status !== 'error' && q.state.data?.status === 'running' ? 1000 : false,
  });
}

/** Another publish of this version is already running. */
export const isPublishRunning = (cause: unknown): boolean =>
  isApiError(cause) && cause.code === 'CATALOG_PUBLISH_RUNNING';

/** The run as the kit draws it. */
export function publishOperation(run: CatalogPublishStatus): Operation {
  const status = run.status === 'done' ? 'succeeded' : run.status;
  const state = run.status === 'done' ? 'done' : run.status;
  return {
    id: run.runId,
    kind: 'catalog.publish',
    status,
    title: `Publish version ${run.version}`,
    text: run.current ? `Moving ${run.current}` : 'Starting',
    orgId: null,
    mode: null,
    target: { type: 'catalog_version', id: String(run.version) },
    step: 'presets',
    steps: [
      {
        key: 'presets',
        label: 'Move plans',
        state,
        done: run.presetsDone,
        total: run.presetsTotal,
        detail: null,
        until: null,
        waitingReason: null,
        group: null,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
      },
    ],
    attempt: 1,
    cancelable: false,
    cancelRequested: false,
    startedBy: { type: 'user', id: null },
    createdAt: run.startedAt,
    startedAt: run.startedAt,
    updatedAt: run.finishedAt ?? run.startedAt,
    finishedAt: run.finishedAt,
    error:
      run.status === 'failed'
        ? {
            code: run.errorCode ?? 'CATALOG_PUBLISH_FAILED',
            message: 'The publish stopped. Retry to resume it.',
            step: 'presets',
            retryable: true,
          }
        : null,
    result: null,
    revision: run.presetsDone,
    pollAfterMs: run.status === 'running' ? 1000 : 0,
  };
}
