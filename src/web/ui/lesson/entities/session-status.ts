import { ScanningSessionListSchema } from '@/shared/contracts/scanning-sessions.ts';
import { sessionKeys } from '../../../admin/scanning/sessions/api.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';

/** Scanning sessions and their status, so Pause and Resume can be seen. The lesson's checks cut off by `since: 'updatedAt'`. */
export const adapter = createAdapter({
  kind: 'session-status',
  roots: [sessionKeys.all],
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/scanning-sessions', ScanningSessionListSchema, {
      query: { orgId, limit: 50 },
      signal,
    }),
});
