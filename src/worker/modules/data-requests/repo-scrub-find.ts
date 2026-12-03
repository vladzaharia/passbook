import { all, type SqlValue } from '../../platform/db.ts';
import { containsAny } from './repo-scrub.ts';

const PAGE = 100;
const LOCKED = "state IN ('sending', 'unknown')";

/** Rows to act on, and how many a trigger holds back (they stay, and the request waits). */
export interface Found<T = string> {
  rows: T[];
  locked: number;
}

const split = <T extends { locked: number }>(rows: T[]): Found<Omit<T, 'locked'>> => ({
  rows: rows.filter((r) => !r.locked).map(({ locked: _, ...rest }) => rest),
  locked: rows.filter((r) => r.locked).length,
});

const inList = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** Captured emails sent to one of the addresses; a capture with a forward in flight is held. */
export async function findCaptures(db: D1Database, orgId: string, emails: string[]) {
  const rows = await all<{ id: string; locked: number }>(
    db,
    `SELECT c.id, EXISTS (SELECT 1 FROM sandbox_forwards f WHERE f.capture_id = c.id AND f.${LOCKED}) AS locked
     FROM captured_emails c WHERE c.org_id = ? AND lower(c.recipient) IN (${inList(emails.length)}) LIMIT ${PAGE}`,
    [orgId, ...emails],
  );
  const s = split(rows);
  return { rows: s.rows.map((r) => r.id), locked: s.locked };
}

/** Forwards a staff member sent to one of the addresses; one in flight is held. */
export async function findForwards(db: D1Database, orgId: string, emails: string[]) {
  const rows = await all<{ id: string; locked: number }>(
    db,
    `SELECT id, (${LOCKED}) AS locked FROM sandbox_forwards
     WHERE org_id = ? AND lower(email) IN (${inList(emails.length)}) LIMIT ${PAGE}`,
    [orgId, ...emails],
  );
  const s = split(rows);
  return { rows: s.rows.map((r) => r.id), locked: s.locked };
}

export interface BundleRow {
  id: string;
  empty: number;
}

/** Bundles addressed to the person; one with a forward in flight is held. */
export async function findBundles(
  db: D1Database,
  orgId: string,
  emails: string[],
): Promise<Found<BundleRow>> {
  const rows = await all<BundleRow & { locked: number }>(
    db,
    `SELECT b.id, NOT EXISTS (SELECT 1 FROM bundle_passes bp WHERE bp.bundle_id = b.id) AS empty,
       EXISTS (SELECT 1 FROM sandbox_forwards f WHERE f.bundle_id = b.id AND f.${LOCKED}) AS locked
     FROM bundles b WHERE b.org_id = ? AND lower(b.holder_email) IN (${inList(emails.length)}) LIMIT ${PAGE}`,
    [orgId, ...emails],
  );
  return split(rows);
}

export interface OutboxRow {
  id: string;
  state: string;
}

/** A `processing` row this old is a stuck worker's: it is cleared like a failed one, so the request is not kept waiting. */
const STUCK_MS = 3_600_000;

/** Outbox rows whose payload names one of the needles. */
export const findOutbox = (db: D1Database, orgId: string, needles: string[], now: number) =>
  all<OutboxRow>(
    db,
    `SELECT id, CASE WHEN state = 'processing' AND coalesce(enqueued_at, created_at) < ? THEN 'failed' ELSE state END AS state
     FROM outbox WHERE org_id = ? AND payload <> '{}' AND ${containsAny(['payload'], needles.length)} LIMIT ${PAGE}`,
    [now - STUCK_MS, orgId, ...needles],
  );

/** Test webhook captures whose headers or body name one of the needles. */
export const findCaptureRequests = async (db: D1Database, orgId: string, needles: string[]) =>
  (
    await all<{ id: string }>(
      db,
      `SELECT id FROM webhook_captures WHERE org_id = ? AND ${containsAny(['headers', 'body'], needles.length)} LIMIT ${PAGE}`,
      [orgId, ...needles],
    )
  ).map((r) => r.id);

export interface ItemRow {
  retention_id: string;
  ordinal: number;
}

/** Retained connection webhook items that claim an erased pass; one with an effect in doubt is held. */
export async function findItems(
  db: D1Database,
  orgId: string,
  ids: string[],
): Promise<Found<ItemRow>> {
  const params: SqlValue[] = [orgId, ...ids];
  const rows = await all<ItemRow & { locked: number }>(
    db,
    `SELECT i.retention_id, i.ordinal, (i.state IN ('started', 'uncertain')) AS locked
     FROM connection_webhook_items i JOIN connection_webhook_retention r ON r.id = i.retention_id
     WHERE r.org_id = ? AND i.claim_pass_id IN (${inList(ids.length)}) LIMIT ${PAGE}`,
    params,
  );
  return split(rows);
}

/** The addresses a stored column holds, in the case they were stored in. */
export async function importEmails(db: D1Database, orgId: string, emails: string[]) {
  const rows = await all<{ holder_email: string }>(
    db,
    `SELECT DISTINCT r.holder_email FROM pass_import_rows r JOIN pass_imports i ON i.id = r.import_id
     WHERE i.org_id = ? AND lower(r.holder_email) IN (${inList(emails.length)}) LIMIT ${PAGE}`,
    [orgId, ...emails],
  );
  return rows.map((r) => r.holder_email);
}
