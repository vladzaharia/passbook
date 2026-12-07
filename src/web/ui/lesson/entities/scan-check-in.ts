import type { QueryClient } from '@tanstack/react-query';
import { ScanRecordListSchema } from '@/shared/contracts/scanners.ts';
import type { SessionResponse } from '../../../../shared/contracts/session.ts';
import { api } from '../../../lib/api.ts';
import { getMode } from '../../../lib/mode.ts';
import type { EntityAdapter } from '../adapter.ts';
import { createAdapter } from '../adapter.ts';
import { polledAdapter } from '../entity-poll.ts';
import type { Row } from '../evaluate.ts';
import { lessonStart } from '../start-stamp.ts';

/** Scan records. The learner scans on the scan page, so the list is fetched again while it is read. */
const base = createAdapter({
  kind: 'scan-check-in',
  roots: [['lesson', 'entity', 'scan-check-in']],
  fetch: ({ orgId }, signal) =>
    api.get('/api/v1/scans', ScanRecordListSchema, { query: { orgId, limit: 100 }, signal }),
});

const actor = (r: Row) => (typeof r.actor === 'object' && r.actor !== null ? (r.actor as Row) : {});

/**
 * Check-ins the signed-in person made as Scan as Admin since the lesson started; undo rows and
 * undone check-ins are not. Only Test mode counts: the practice kit never lives in Live. The
 * lesson's `where` pins the row to the kit pass, which only the practice session admits.
 */
function own(qc: QueryClient, rows: readonly Row[]): readonly Row[] {
  const session = qc.getQueryData<SessionResponse>(['session']);
  if (!session?.authenticated || getMode() !== 'test') return [];
  const me = session.user.id;
  const since = lessonStart();
  return rows.filter(
    (r) =>
      r.kind === 'check_in' &&
      r.outcome === 'ok' &&
      !r.undoneAt &&
      Number(r.at ?? 0) >= since &&
      actor(r).type === 'user' &&
      actor(r).id === me,
  );
}

const inner: EntityAdapter = {
  roots: base.roots,
  read: (qc, scope) => own(qc, base.read(qc, scope)),
  refresh: async (qc, scope) => own(qc, await base.refresh(qc, scope)),
};
export const adapter = polledAdapter(inner);
