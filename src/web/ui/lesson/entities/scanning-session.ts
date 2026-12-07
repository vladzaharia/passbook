import { ScanningSessionListSchema } from '../../../../shared/contracts/scanning-sessions.ts';
import { sessionKeys } from '../../../admin/scanning/sessions/api.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';
import { polled } from '../poll-adapter.ts';

/** Scanning sessions: the cached lists, and a fresh first page, while a check reads them. */
export const adapter = polled(
  createAdapter({
    kind: 'scanning-session',
    roots: [sessionKeys.all, ['lesson', 'entity', 'scanning-session']],
    accept: (key) => key[3] === 'list',
    fetch: ({ orgId }, signal) =>
      api.get('/api/v1/scanning-sessions', ScanningSessionListSchema, {
        query: { orgId, limit: 50 },
        signal,
      }),
  }),
);
