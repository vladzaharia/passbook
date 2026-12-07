import { ScanningSessionListSchema } from '@/shared/contracts/scanning-sessions.ts';
import { sessionKeys } from '../../../admin/scanning/sessions/api.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';
import { lessonStart } from '../start-stamp.ts';

/** Scanning sessions and their status, so Pause and Resume can be seen. A row last changed before the lesson is not the learner's, so an old Pause or an already active session does not tick. */
export const adapter = createAdapter({
  kind: 'session-status',
  roots: [sessionKeys.all],
  rowOk: (r) => Number(r.updatedAt ?? 0) >= lessonStart(),
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/scanning-sessions', ScanningSessionListSchema, {
      query: { orgId, limit: 50 },
      signal,
    }),
});
