import { ApiKeyListSchema } from '../../../../shared/contracts/api-keys.ts';
import { API_KEYS_ROOT } from '../../../admin/api-keys/queries.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';

/** API keys: the cached key lists, and a fresh list of the organization's live keys. */
export const adapter = createAdapter({
  kind: 'api-key',
  roots: [API_KEYS_ROOT],
  // The key lists end in their state; only the live one holds usable keys, and a platform key is not the org's.
  accept: (key) => key.at(-1) === 'live',
  rowOk: (row) => !row.revokedAt && row.orgId !== null,
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/api-keys', ApiKeyListSchema, {
      query: { orgId, state: 'live', limit: 50 },
      signal,
    }),
});
