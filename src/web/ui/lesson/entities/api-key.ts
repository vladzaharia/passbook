import { ApiKeyListSchema } from '../../../../shared/contracts/api-keys.ts';
import { API_KEYS_ROOT } from '../../../admin/api-keys/queries.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';

/** API keys: the cached key lists, and a fresh list of the organization's live keys. */
export const adapter = createAdapter({
  kind: 'api-key',
  roots: [API_KEYS_ROOT],
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/api-keys', ApiKeyListSchema, {
      query: { orgId, state: 'live', limit: 50 },
      signal,
    }),
});
