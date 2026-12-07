import type { QueryClient } from '@tanstack/react-query';
import { ApiKeyListSchema } from '../../../../shared/contracts/api-keys.ts';
import type { SessionResponse } from '../../../../shared/contracts/session.ts';
import { API_KEYS_ROOT } from '../../../admin/api-keys/queries.ts';
import { api } from '../../../lib/api.ts';
import type { EntityAdapter } from '../adapter.ts';
import { createAdapter } from '../adapter.ts';
import type { Row } from '../evaluate.ts';

/** API keys: the cached key lists, and a fresh list of the organization's live keys. */
const base = createAdapter({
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

let since = 0;
/** Keys made before this time are not the lesson's; 0 admits all (a resumed lesson, where the server still checks). */
export const setKeysSince = (ms: number) => {
  since = ms;
};

/** Only the signed-in person's own keys made since the lesson started, newest first. */
function own(qc: QueryClient, rows: readonly Row[]): readonly Row[] {
  const session = qc.getQueryData<SessionResponse>(['session']);
  if (!session?.authenticated) return [];
  const me = session.user.id;
  return rows
    .filter((r) => r.createdBy === me && Number(r.createdAt ?? 0) >= since)
    .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0));
}

export const adapter: EntityAdapter = {
  roots: base.roots,
  read: (qc, scope) => own(qc, base.read(qc, scope)),
  refresh: async (qc, scope) => own(qc, await base.refresh(qc, scope)),
};
