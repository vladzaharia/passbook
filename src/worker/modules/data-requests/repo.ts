import type {
  DataRequest,
  DataRequestState,
  ErasedCounts,
  VerifiedBy,
} from '../../../shared/contracts/data-requests.ts';
import { all, chunk, first, placeholders } from '../../platform/db.ts';

export interface RequestRow {
  id: string;
  org_id: string;
  user_id: string | null;
  contact_email: string | null;
  kind: 'export' | 'erasure';
  state: DataRequestState;
  note: string | null;
  response: string | null;
  decline_reason: string | null;
  export_key: string | null;
  created_at: number;
  due_at: number;
  extended_at: number | null;
  closed_at: number | null;
  closed_by: string | null;
  row_version: number;
  subject_key: string | null;
  verified_by: string | null;
  phase: string | null;
  erased_counts: string | null;
  erase_lease_until: number | null;
  erase_last_at: number | null;
  providers_slow_since: number | null;
}

/** When an erasure still inside its grace starts, else null: nothing is erased before then, so withdraw still works. */
export const graceEnd = (
  row: Pick<RequestRow, 'state' | 'phase' | 'erase_last_at' | 'erase_lease_until'>,
  now: number,
): number | null =>
  row.state === 'erasing' &&
  row.phase === 'passes' &&
  row.erase_last_at === null &&
  row.erase_lease_until !== null &&
  row.erase_lease_until > now
    ? row.erase_lease_until
    : null;

export const OPEN_STATES: readonly DataRequestState[] = ['open', 'erasing', 'on_hold'];

/** The caller's org and the id: another org's request is not found. */
export const getRequest = (db: D1Database, orgId: string, id: string) =>
  first<RequestRow>(db, 'SELECT * FROM data_requests WHERE org_id = ? AND id = ?', [orgId, id]);

export const listRequests = (
  db: D1Database,
  orgId: string,
  state: DataRequestState | undefined,
  limit: number,
) =>
  all<RequestRow>(
    db,
    `SELECT * FROM data_requests WHERE org_id = ?${state ? ' AND state = ?' : ''}
     ORDER BY created_at DESC, id DESC LIMIT ?`,
    state ? [orgId, state, limit] : [orgId, limit],
  );

export const findOpen = (db: D1Database, orgId: string, subjectKey: string, kind: string) =>
  first<{ id: string }>(
    db,
    `SELECT id FROM data_requests
     WHERE org_id = ? AND subject_key = ? AND kind = ? AND state IN ('open', 'erasing', 'on_hold')`,
    [orgId, subjectKey, kind],
  );

/** True when any of the passes (by ref) is already in an open request of this kind: one erasure per pass at a time. */
export async function overlapsOpen(
  db: D1Database,
  orgId: string,
  kind: string,
  refs: string[],
): Promise<boolean> {
  for (const part of chunk(refs, 90)) {
    const row = await first<{ n: number }>(
      db,
      `SELECT 1 AS n FROM data_request_passes p JOIN data_requests r ON r.id = p.request_id
       WHERE r.org_id = ? AND r.kind = ? AND r.state IN ('open', 'erasing', 'on_hold')
         AND p.released_at IS NULL AND p.pass_ref IN (${placeholders(part.length)}) LIMIT 1`,
      [orgId, kind, ...part],
    );
    if (row) return true;
  }
  return false;
}

/** Snapshot sizes per request. */
export async function passCounts(
  db: D1Database,
  orgId: string,
  ids: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const part of chunk(ids)) {
    const rows = await all<{ request_id: string; n: number }>(
      db,
      `SELECT p.request_id, COUNT(*) AS n FROM data_request_passes p
       JOIN data_requests r ON r.id = p.request_id
       WHERE r.org_id = ? AND p.request_id IN (${placeholders(part.length)}) GROUP BY p.request_id`,
      [orgId, ...part],
    );
    for (const r of rows) out.set(r.request_id, r.n);
  }
  return out;
}

/** The retention receipt each closed request wrote, by request id. */
export async function receiptIds(
  db: D1Database,
  orgId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunk(ids)) {
    const rows = await all<{ id: string; request_id: string }>(
      db,
      `SELECT id, request_id FROM retention_receipts
       WHERE org_id = ? AND request_id IN (${placeholders(part.length)})`,
      [orgId, ...part],
    );
    for (const r of rows) out.set(r.request_id, r.id);
  }
  return out;
}

export const existingRefs = async (
  db: D1Database,
  orgId: string,
  requestId: string,
): Promise<Set<string>> =>
  new Set(
    (
      await all<{ pass_ref: string }>(
        db,
        `SELECT p.pass_ref FROM data_request_passes p JOIN data_requests r ON r.id = p.request_id
         WHERE r.org_id = ? AND p.request_id = ?`,
        [orgId, requestId],
      )
    ).map((r) => r.pass_ref),
  );

export const snapshotPassIds = async (
  db: D1Database,
  orgId: string,
  requestId: string,
): Promise<string[]> =>
  (
    await all<{ pass_id: string }>(
      db,
      `SELECT p.pass_id FROM data_request_passes p JOIN data_requests r ON r.id = p.request_id
       WHERE r.org_id = ? AND p.request_id = ? AND p.pass_id IS NOT NULL`,
      [orgId, requestId],
    )
  ).map((r) => r.pass_id);

export interface Selector {
  userId?: string | null;
  email?: string | null;
  passIds?: readonly string[];
  externalIds?: readonly string[];
}

/** Ids of the org's passes (either mode) that belong to the person the selector names. */
export async function matchPasses(db: D1Database, orgId: string, sel: Selector): Promise<string[]> {
  const found = new Set<string>();
  const add = (rows: { id: string }[]) => {
    for (const r of rows) found.add(r.id);
  };
  if (sel.userId)
    add(
      await all<{ id: string }>(
        db,
        `SELECT id FROM passes WHERE org_id = ? AND (owner_user_id = ?
           OR holder_email IN (SELECT email FROM user_emails WHERE user_id = ?))`,
        [orgId, sel.userId, sel.userId],
      ),
    );
  if (sel.email)
    add(
      await all<{ id: string }>(
        db,
        `SELECT id FROM passes WHERE org_id = ? AND (holder_email = ?
           OR owner_user_id IN (SELECT user_id FROM user_emails WHERE email = ?))`,
        [orgId, sel.email, sel.email],
      ),
    );
  for (const [column, values] of [
    ['id', sel.passIds],
    ['external_id', sel.externalIds],
  ] as const)
    for (const part of chunk(values ?? []))
      add(
        await all<{ id: string }>(
          db,
          `SELECT id FROM passes WHERE org_id = ? AND ${column} IN (${placeholders(part.length)})`,
          [orgId, ...part],
        ),
      );
  return [...found].sort();
}

export const exportRows = async (db: D1Database, orgId: string, ids: string[]) => {
  const out: Record<string, unknown>[] = [];
  for (const part of chunk(ids))
    out.push(
      ...(await all<Record<string, unknown>>(
        db,
        `SELECT id, serial, template_id, status, mode, display_title, display_subtitle, external_id,
                holder_email, personalization, created_at
         FROM passes WHERE org_id = ? AND id IN (${placeholders(part.length)}) ORDER BY id`,
        [orgId, ...part],
      )),
    );
  return out;
};

const parseCounts = (raw: string | null): ErasedCounts | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ErasedCounts;
  } catch {
    return null;
  }
};

export function toDataRequest(
  row: RequestRow,
  extra: { passCount: number; receiptId: string | null; showEmail: boolean; now: number },
): DataRequest {
  return {
    id: row.id,
    kind: row.kind,
    state: row.state,
    createdAt: row.created_at,
    dueAt: row.due_at,
    overdue: OPEN_STATES.includes(row.state) && extra.now > row.due_at,
    extended: row.extended_at !== null,
    passCount: extra.passCount,
    contactEmail: extra.showEmail ? row.contact_email : null,
    note: row.note,
    response: row.response,
    declineReason: row.decline_reason as DataRequest['declineReason'],
    closedAt: row.closed_at,
    rowVersion: row.row_version,
    verifiedBy: row.verified_by as VerifiedBy | null,
    phase: row.phase as DataRequest['phase'],
    erasedCounts: parseCounts(row.erased_counts),
    receiptId: extra.receiptId,
    startsAt: graceEnd(row, extra.now),
  };
}

/** Who holds each pass now: the inputs of its owner fence. */
export async function passOwners(
  db: D1Database,
  orgId: string,
  ids: string[],
): Promise<Map<string, { holder_email: string | null; owner_user_id: string | null }>> {
  const out = new Map<string, { holder_email: string | null; owner_user_id: string | null }>();
  for (const part of chunk(ids)) {
    const rows = await all<{
      id: string;
      holder_email: string | null;
      owner_user_id: string | null;
    }>(
      db,
      `SELECT id, holder_email, owner_user_id FROM passes WHERE org_id = ? AND id IN (${placeholders(part.length)})`,
      [orgId, ...part],
    );
    for (const r of rows) out.set(r.id, r);
  }
  return out;
}

export interface ExportRow {
  id: string;
  org_id: string;
  export_key: string;
}

/** Finished exports older than the cutoff, across orgs: the sweep removes their files. */
export const expiredExports = (db: D1Database, cutoff: number, limit: number) =>
  all<ExportRow>(
    db,
    `SELECT id, org_id, export_key FROM data_requests
     WHERE state = 'done' AND export_key IS NOT NULL AND closed_at < ? ORDER BY closed_at LIMIT ?`,
    [cutoff, limit],
  );

/** The org's exports that hold the person's data: by the request's subject, the holder's user or any of its keys. */
export async function subjectExports(
  db: D1Database,
  orgId: string,
  subjectKeys: string[],
  userId: string | null,
): Promise<ExportRow[]> {
  const rows: ExportRow[] = [];
  for (const part of chunk(subjectKeys, 80)) {
    const byUser = userId ? ' OR user_id = ?' : '';
    rows.push(
      ...(await all<ExportRow>(
        db,
        `SELECT id, org_id, export_key FROM data_requests
         WHERE org_id = ? AND export_key IS NOT NULL
           AND (subject_key IN (${placeholders(part.length)})${byUser})`,
        [orgId, ...part, ...(userId ? [userId] : [])],
      )),
    );
  }
  return rows;
}
