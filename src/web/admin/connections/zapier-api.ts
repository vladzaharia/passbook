import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  ApiKeyListSchema,
  type ApiKeySchema,
  MintedApiKeySchema,
} from '@/shared/contracts/api-keys.ts';
import { WebhookEndpointListSchema } from '@/shared/contracts/webhooks.ts';
import { api } from '../../lib/api.ts';
import { useMode } from '../../lib/mode.ts';
import { webhookKeys } from './webhooks/api.ts';

export type ZapierKey = z.infer<typeof ApiKeySchema>;

const keys = {
  hooks: (connectionId: string, mode: string) =>
    ['admin', 'zapier', 'hooks', connectionId, mode] as const,
  key: (connectionId: string, mode: string) =>
    ['admin', 'zapier', 'key', connectionId, mode] as const,
};

/** The hooks this connection owns, in the current mode. */
export function useZapierHooks(connectionId: string, orgId: string) {
  const mode = useMode();
  return useQuery({
    queryKey: keys.hooks(connectionId, mode),
    queryFn: ({ signal }) =>
      api.get('/api/v1/webhook-endpoints', WebhookEndpointListSchema, {
        query: { orgId, owner: connectionId },
        signal,
      }),
    refetchInterval: 30_000,
  });
}

/** The connection's open key in this mode: the one named for it, with only the hooks scope. */
export function useZapierKey(connectionId: string, orgId: string, name: string) {
  const mode = useMode();
  return useQuery({
    queryKey: keys.key(connectionId, mode),
    queryFn: async ({ signal }) => {
      const page = await api.get('/api/v1/api-keys', ApiKeyListSchema, {
        query: { orgId, state: 'live', limit: 100 },
        signal,
      });
      return (
        page.items.find(
          (k) =>
            k.mode === mode &&
            k.name === `Zapier: ${name}`.slice(0, 120) &&
            k.scopes.length === 1 &&
            k.scopes[0] === 'zapier:hooks',
        ) ?? null
      );
    },
  });
}

export function useZapierActions(connectionId: string) {
  const client = useQueryClient();
  const mode = useMode();
  const refresh = () => {
    void client.invalidateQueries({ queryKey: keys.hooks(connectionId, mode) });
    void client.invalidateQueries({ queryKey: keys.key(connectionId, mode) });
    void client.invalidateQueries({ queryKey: webhookKeys.all });
  };
  return {
    deleteHook: useMutation({
      mutationFn: (hookId: string) =>
        api.delete(
          `/api/v1/connections/${encodeURIComponent(connectionId)}/zapier-hooks/${encodeURIComponent(hookId)}`,
        ),
      onSuccess: refresh,
    }),
    reconnect: useMutation({
      mutationFn: () =>
        api.post(
          `/api/v1/connections/${encodeURIComponent(connectionId)}/zapier-key`,
          MintedApiKeySchema,
          {},
        ),
      onSuccess: refresh,
    }),
    revoke: useMutation({
      mutationFn: ({ id, orgId }: { id: string; orgId: string }) =>
        api.delete(`/api/v1/api-keys/${encodeURIComponent(id)}`, { query: { orgId } }),
      onSuccess: refresh,
    }),
  };
}
