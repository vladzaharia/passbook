import type { QueryClient } from '@tanstack/react-query';
import { StaffListSchema } from '../../../admin/scanning/badges/use-badge-person.ts';
import { api } from '../../../lib/api.ts';
import type { EntityAdapter } from '../adapter.ts';
import { createAdapter } from '../adapter.ts';
import type { Row } from '../evaluate.ts';
import { firstValue, lessonStart } from '../start-stamp.ts';

/** Scanning staff: the cached roster, and a fresh list. A PIN is never read, only when it was set. */
const base = createAdapter({
  kind: 'scan-staff',
  roots: [
    ['admin', 'scanning', 'staff'],
    ['lesson', 'entity', 'scan-staff'],
  ],
  // The roster's own lists, not the options lists the pickers keep.
  accept: (key) => key[3] !== 'options',
  rowOk: (row) => typeof row.pinSetAt === 'number' && !row.disabledAt,
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/scan-staff', StaffListSchema, { query: { orgId, limit: 50 }, signal }),
});

/** Only staff whose PIN was set since the lesson started; `pinRenewed` once it is set again. */
function own(_qc: QueryClient, rows: readonly Row[]): readonly Row[] {
  const since = lessonStart();
  return rows
    .filter((r) => Number(r.pinSetAt) >= since)
    .map((r) => ({
      ...r,
      pinRenewed: Number(r.pinSetAt) > firstValue(String(r.id), Number(r.pinSetAt)),
    }));
}

export const adapter: EntityAdapter = {
  roots: base.roots,
  read: (qc, scope) => own(qc, base.read(qc, scope)),
  refresh: async (qc, scope) => own(qc, await base.refresh(qc, scope)),
};
