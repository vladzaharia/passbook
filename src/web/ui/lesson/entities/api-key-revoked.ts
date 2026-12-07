import { ApiKeyListSchema } from '../../../../shared/contracts/api-keys.ts';
import { API_KEYS_ROOT } from '../../../admin/api-keys/queries.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';

/** Revoked API keys: a revoked row in any cached key list counts, and so does a fresh list of the revoked ones. */
export const adapter = createAdapter({
  kind: 'api-key-revoked',
  roots: [API_KEYS_ROOT],
  rowOk: (row) => Boolean(row.revokedAt) && row.orgId !== null,
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/api-keys', ApiKeyListSchema, {
      query: { orgId, state: 'revoked', limit: 50 },
      signal,
    }),
});
