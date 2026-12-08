import type { QueryClient } from '@tanstack/react-query';
import { COPY } from '../../../../shared/tours/lessons/staff-and-pins/copy.ts';
import { StaffListSchema } from '../../../admin/scanning/badges/use-badge-person.ts';
import { api } from '../../../lib/api.ts';
import type { EntityAdapter } from '../adapter.ts';
import { createAdapter } from '../adapter.ts';
import type { Row } from '../evaluate.ts';

/**
 * The learner's practice staff row. The server flags `practice` (with `createdAt` and `createdBy`) only
 * on the viewer's own row, in Test; the fresh read asks for that person by name, so the row cannot fall
 * off a page. A PIN is never read, only when it was set.
 */
const base = createAdapter({
  kind: 'scan-staff',
  roots: [
    ['admin', 'scanning', 'staff'],
    ['lesson', 'entity', 'scan-staff'],
  ],
  // The roster's own lists, not the options lists the pickers keep.
  accept: (key) => key[3] !== 'options',
  rowOk: (row) => row.practice === true && !row.disabledAt,
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/scan-staff', StaffListSchema, {
      query: { orgId, q: COPY.person, limit: 50 },
      signal,
    }),
});

/** `pinRenewed` once the PIN is set again after the person was made (both start at the same instant). */
function renewed(_qc: QueryClient, rows: readonly Row[]): readonly Row[] {
  return rows.map((r) => ({
    ...r,
    pinRenewed: Number(r.pinSetAt) > Number(r.createdAt),
  }));
}

export const adapter: EntityAdapter = {
  roots: base.roots,
  read: (qc, scope) => renewed(qc, base.read(qc, scope)),
  refresh: async (qc, scope) => renewed(qc, await base.refresh(qc, scope)),
};
