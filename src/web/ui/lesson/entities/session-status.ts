import { ScanningSessionListSchema } from '@/shared/contracts/scanning-sessions.ts';
import { sessionKeys } from '../../../admin/scanning/sessions/api.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';
import { lessonStart } from '../start-stamp.ts';

/** Scanning sessions and their status, so Pause and Resume can be seen. A pause from before the lesson is not the learner's. */
export const adapter = createAdapter({
  kind: 'session-status',
  roots: [sessionKeys.all],
  rowOk: (r) => r.status !== 'paused' || Number(r.updatedAt ?? 0) >= lessonStart(),
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/scanning-sessions', ScanningSessionListSchema, {
      query: { orgId, limit: 50 },
      signal,
    }),
});
