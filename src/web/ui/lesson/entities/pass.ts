import { PassListSchema } from '../../../../shared/contracts/passes.ts';
import { passKeys } from '../../../admin/passes/api.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';

const HOLDS_ROWS = new Set(['list', 'detail']);

/** Passes: the cached lists and details, and a fresh first page of the organization's passes. */
export const adapter = createAdapter({
  kind: 'pass',
  roots: [passKeys.all],
  accept: (key) => HOLDS_ROWS.has(String(key[2])),
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/passes', PassListSchema, { query: { orgId, limit: 50 }, signal }),
});
