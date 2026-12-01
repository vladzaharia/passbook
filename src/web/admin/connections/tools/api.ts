import { useMutation, useQuery } from '@tanstack/react-query';
import { OpSchema } from '@/shared/contracts/connections-ops.ts';
import {
  DeliverySchema,
  type OAUTH_OUTCOMES,
  OAuthRunSchema,
  ToolConnectionListSchema,
  ToolLinkListSchema,
  ToolOpListSchema,
} from '@/shared/contracts/workbench-connection-tools.ts';
import { useToolApi, useToolKey } from '../../../lib/tool-api.tsx';

const BASE = '/api/v1/workbench/connection-tools';

export type OAuthOutcome = (typeof OAUTH_OUTCOMES)[number];

/** The tools' reads and writes, on the host's client: the session's in admin, the Workbench token in the Workbench. */
export function useConnectionToolsApi(orgId: string) {
  const api = useToolApi();
  const key = useToolKey();
  const scope = { orgId };
  return {
    key,
    connections: () => api.get(`${BASE}/connections`, ToolConnectionListSchema, { query: scope }),
    links: (connection: string) =>
      api.get(`${BASE}/links`, ToolLinkListSchema, { query: { ...scope, connection } }),
    ops: (connection: string) =>
      api.get(`${BASE}/ops`, ToolOpListSchema, { query: { ...scope, connection } }),
    retryOp: (connection: string, opId: string) =>
      api.post(`${BASE}/ops/retry`, OpSchema, { ...scope, connection, opId }),
    sample: (connection: string, event: string, payload: string, sign: boolean) =>
      api.post(`${BASE}/sample`, DeliverySchema, { ...scope, connection, event, payload, sign }),
    replay: (connection: string, event: string, payload: string) =>
      api.post(`${BASE}/replay`, DeliverySchema, { ...scope, connection, event, payload }),
    oauth: (connection: string, outcome: OAuthOutcome) =>
      api.post(`${BASE}/oauth`, OAuthRunSchema, { ...scope, connection, outcome }),
  };
}

export type ConnectionToolsApi = ReturnType<typeof useConnectionToolsApi>;

export function useToolQuery<T>(
  name: string,
  id: string,
  orgId: string,
  run: () => Promise<T>,
  enabled = true,
) {
  const { key } = useConnectionToolsApi(orgId);
  return useQuery({
    queryKey: ['connection-tools', name, orgId, id, ...key],
    queryFn: run,
    enabled,
  });
}

export { useMutation };
