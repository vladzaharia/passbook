import { grant } from '../../platform/authority.ts';
import { gt } from '../../platform/authority-expr.ts';
import { REQUESTER_PURPOSE, REQUESTER_TABLES } from '../../platform/authority-requester.ts';
import { all, chunk, first, type SqlValue } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { RequestRow } from './repo.ts';
import { type PassRef, REF_CHUNK } from './repo-grants.ts';

export interface HolderRequest {
  id: string;
  orgId: string;
  userId: string;
  kind: 'export' | 'erasure';
  state: 'open' | 'erasing';
  note: string | null;
  now: number;
  dueAt: number;
  subjectKey: string;
  /** An erasure starts only after this: the job's lease is held until then, and the holder can withdraw. */
  graceUntil: number | null;
}

/** The signed-in person and the request they act on; the grant binds every write to both. */
export interface Requester {
  userId: string;
  sessionIdHash: string;
  orgId: string;
}

const requesterGrant = (ctx: ServiceContext, who: Requester, requestId: string) =>
  grant(ctx, {
    purpose: REQUESTER_PURPOSE,
    principal: { kind: 'requester', ...who },
    target: requestId,
    tables: REQUESTER_TABLES,
  });

/**
 * A holder files for themself. No tenant grant fits: the caller has no org capability, only the session
 * that owns the passes the request names (`passes` matched on `owner_user_id` by the service).
 */
export async function insertHolderRequest(
  ctx: ServiceContext,
  sessionIdHash: string,
  r: HolderRequest,
  refs: PassRef[],
): Promise<void> {
  const g = requesterGrant(ctx, { userId: r.userId, sessionIdHash, orgId: r.orgId }, r.id);
  g.insertSelect(
    'data_requests',
    [
      'id',
      'user_id',
      'kind',
      'state',
      'phase',
      'note',
      'created_at',
      'due_at',
      'row_version',
      'subject_key',
      'erase_lease_until',
    ],
    [
      r.id,
      r.userId,
      r.kind,
      r.state,
      r.state === 'erasing' ? 'passes' : null,
      r.note,
      r.now,
      r.dueAt,
      0,
      r.subjectKey,
      r.graceUntil,
    ],
  );
  for (const part of chunk(refs, REF_CHUNK))
    g.insertJoined('data_request_passes', {
      parents: { request_id: r.id },
      columns: ['pass_ref', 'pass_id', 'scrub_id', 'fence'],
      rows: part.map((p): SqlValue[] => [p.ref, p.id, p.id, p.fence]),
    });
  await g.commit();
}

/**
 * Only the holder's own request, while it is open or an erasure still inside its grace (nothing erased yet).
 * The email and note go with the close. Two updates stand for the one OR; the first ends what the second
 * would match, so at most one row changes.
 */
export async function withdrawHolderRequest(
  ctx: ServiceContext,
  who: Requester,
  id: string,
  now: number,
): Promise<boolean> {
  const g = requesterGrant(ctx, who, id);
  const set = {
    state: 'withdrawn',
    closed_at: now,
    closed_by: `u:${who.userId}`,
    contact_email: null,
    note: null,
  };
  const own = { id, user_id: who.userId };
  const one = g.update('data_requests', {
    set,
    inc: ['row_version'],
    where: { ...own, state: 'open' },
    returning: ['id'],
  });
  const grace = g.update('data_requests', {
    set,
    inc: ['row_version'],
    where: {
      ...own,
      state: 'erasing',
      phase: 'passes',
      erase_last_at: null,
      erase_lease_until: gt(now),
    },
    returning: ['id'],
  });
  const results = await g.commit();
  return [one, grace].some((s) => (results[g.indexOf(s)]?.results.length ?? 0) === 1);
}

export interface MineRow extends RequestRow {
  org_name: string;
}

export const listMine = (db: D1Database, userId: string) =>
  all<MineRow>(
    db,
    `SELECT r.*, o.name AS org_name FROM data_requests r JOIN orgs o ON o.id = r.org_id
     WHERE r.user_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT 100`,
    [userId],
  );

export const getMine = (db: D1Database, userId: string, id: string) =>
  first<MineRow>(
    db,
    `SELECT r.*, o.name AS org_name FROM data_requests r JOIN orgs o ON o.id = r.org_id
     WHERE r.user_id = ? AND r.id = ?`,
    [userId, id],
  );

/** Every org with a pass the person holds, however old or voided: what `matchPasses` would find. */
export const listMyOrgs = (db: D1Database, userId: string) =>
  all<{ orgId: string; name: string }>(
    db,
    `SELECT o.id AS orgId, o.name AS name FROM orgs o
     WHERE o.id IN (SELECT p.org_id FROM passes p WHERE p.owner_user_id = ?
       OR p.holder_email IN (SELECT email FROM user_emails WHERE user_id = ?))
     ORDER BY o.name, o.id`,
    [userId, userId],
  );
