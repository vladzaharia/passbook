import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { OkSchema } from '@/shared/contracts/common.ts';
import {
  ConnectionListSchema,
  TestConnectionResponseSchema,
} from '@/shared/contracts/connections.ts';
import { LinkListSchema, LinkSchema } from '@/shared/contracts/connections-links.ts';
import { OAuthStartSchema } from '@/shared/contracts/connections-oauth.ts';
import { OpListSchema, OpSchema } from '@/shared/contracts/connections-ops.ts';
import { useToolApi, useToolKey } from '../../../lib/tool-api.tsx';

const CONNECTIONS = '/api/v1/connections';
const at = (id: string) => encodeURIComponent(id);

/** What the server keeps of a webhook it could not apply: no payload, only its state. */
export const RetainedListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      eventRef: z.string(),
      state: z.enum(['pending', 'failed', 'blocked', 'resolved', 'ignored']),
      errorCode: z.string().nullable(),
      receivedAt: z.number(),
    }),
  ),
});

const keys = (key: readonly string[], ...rest: string[]) =>
  ['connection-tools', ...rest, ...key] as const;

/** The tools' reads and writes, on the host's client: the session's in admin, the Workbench token in the Workbench. */
export function useConnectionToolsApi() {
  const api = useToolApi();
  const key = useToolKey();
  return {
    key,
    connections: (orgId: string) =>
      api.get(CONNECTIONS, ConnectionListSchema, { query: { orgId, limit: 200 } }),
    links: (id: string) => api.get(`${CONNECTIONS}/${at(id)}/links`, LinkListSchema),
    addLink: (id: string, body: { objectType: string; externalId: string; localId: string }) =>
      api.post(`${CONNECTIONS}/${at(id)}/links`, LinkSchema, body),
    unlink: (id: string, linkId: string) =>
      api.delete(`${CONNECTIONS}/${at(id)}/links/${at(linkId)}`),
    ops: (id: string) => api.get(`${CONNECTIONS}/${at(id)}/ops`, OpListSchema),
    retryOp: (id: string, opId: string) =>
      api.post(`${CONNECTIONS}/${at(id)}/ops/${at(opId)}/retry`, OpSchema),
    retained: (id: string) =>
      api.get(`${CONNECTIONS}/${at(id)}/webhook-failures`, RetainedListSchema),
    replay: (id: string, retentionId: string) =>
      api.post(`${CONNECTIONS}/${at(id)}/webhook-failures/${at(retentionId)}/replay`, OkSchema),
    sample: (id: string) => api.post(`${CONNECTIONS}/${at(id)}/test`, TestConnectionResponseSchema),
    oauthStart: (id: string) => api.post(`${CONNECTIONS}/${at(id)}/oauth/start`, OAuthStartSchema),
  };
}

export function useToolQuery<T>(
  name: string,
  id: string | undefined,
  run: (id: string) => Promise<T>,
) {
  const { key } = useConnectionToolsApi();
  return useQuery({
    queryKey: keys(key, name, id ?? ''),
    queryFn: () => run(id as string),
    enabled: Boolean(id),
  });
}

/** A write that reads the named list again once it lands. */
export function useToolWrite<A, R>(name: string, run: (arg: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['connection-tools', name] }),
  });
}
