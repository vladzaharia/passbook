import { stmt } from '../../platform/db.ts';
import { safeEqual } from '../../platform/ids.ts';
import { cacheEvict, type GuardCacheEntry } from './guard-cache.ts';
import { HAS_SCREENS_SQL, scannerEpochsOf } from './repo-device.ts';
import type { GuardReads } from './repo-guard.ts';
import { COLUMNS as STAFF_COLUMNS, type StaffRaw } from './repo-staff.ts';

interface Moving {
  revoked_at: number | null;
  credential_epoch: number;
  config_epoch: number;
  org_status: string | null;
  staff_id: string | null;
  staff_since: number | null;
  staff_auth_epoch: number;
  staff_seen_at: number | null;
  staff_confirmed_at: number | null;
  staff_until: number | null;
  token_hash: string | null;
  csrf_secret: string | null;
  has_screens: number;
  session_mark: string | null;
  events_mark: string | null;
}

/** What a session's divergence is judged by: its epoch, status and `updated_at` (the roster's key). */
const sessionMarkOf = (reads: GuardReads): string | null =>
  reads.session
    ? `${reads.session.config_epoch}:${reads.session.status}:${reads.session.updated_at}`
    : null;

/** Each event the entry holds, by id: its epoch and whether it is archived. */
const eventsMarkOf = (reads: GuardReads): string =>
  [...reads.events.values()]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((e) => `${e.id}:${e.config_epoch}:${e.archived_at ?? ''}`)
    .join('|');

/**
 * What a hit still reads per request, in one statement: the scanner's revocation, epochs, token hash,
 * CSRF secret, screens and org status, the session's and events' epochs, and the staff binding with its
 * row. The rest of the guard's batch is served from the entry. A route whose claim grant re-checks all
 * of that in SQL, on a device with no staff sign-in, reads nothing.
 *
 * Returns null when anything diverged from the entry or the presented token no longer matches the row:
 * the entry is evicted and the caller runs the guard again as a miss, which re-resolves by token and
 * refuses exactly as a cold request does.
 */
export async function revalidateHit(
  db: D1Database,
  hash: string,
  entry: GuardCacheEntry,
  options: { grant?: boolean },
): Promise<GuardReads | null> {
  const { scanner } = entry.reads;
  const staffMatters = scanner.kind !== 'terminal' && entry.staffSignIn !== false;
  // Nothing is read here, so whether screens watch the device is unknown: the publish reads it itself.
  if (options.grant && !staffMatters) {
    return { ...entry.reads, scanner: { ...scanner, hasScreens: undefined } };
  }
  const statements = [
    stmt(
      db,
      `SELECT revoked_at, credential_epoch, config_epoch, staff_id, staff_since, staff_auth_epoch,
         staff_seen_at, staff_confirmed_at, staff_until, token_hash, csrf_secret,
         ${HAS_SCREENS_SQL} AS has_screens,
         (SELECT status FROM orgs WHERE orgs.id=scanners.org_id) AS org_status,
         (SELECT config_epoch || ':' || status || ':' || updated_at FROM scanning_sessions WHERE id = ?2) AS session_mark,
         (SELECT group_concat(id || ':' || config_epoch || ':' || COALESCE(archived_at, ''), '|')
            FROM (SELECT id, config_epoch, archived_at FROM scan_events
                  WHERE id IN (SELECT value FROM json_each(?3)) ORDER BY id)) AS events_mark
         FROM scanners WHERE id = ?1`,
      [scanner.id, entry.reads.session?.id ?? null, JSON.stringify([...entry.reads.events.keys()])],
    ),
    ...(staffMatters
      ? [
          stmt(
            db,
            `SELECT ${STAFF_COLUMNS} FROM scan_staff
               WHERE id = (SELECT staff_id FROM scanners WHERE id = ?1) AND org_id = ?2`,
            [scanner.id, scanner.orgId],
          ),
        ]
      : []),
  ];
  const results = await db.batch(statements);
  const moving = results[0]?.results?.[0] as Moving | undefined;
  const epochs = scannerEpochsOf(scanner);
  if (
    !moving ||
    moving.revoked_at !== null ||
    moving.org_status !== 'active' ||
    moving.credential_epoch !== epochs.credential ||
    moving.config_epoch !== epochs.config ||
    !moving.token_hash ||
    !(await safeEqual(hash, moving.token_hash)) ||
    moving.session_mark !== sessionMarkOf(entry.reads) ||
    (moving.events_mark ?? '') !== eventsMarkOf(entry.reads)
  ) {
    cacheEvict(hash);
    return null;
  }
  return {
    ...entry.reads,
    scanner: {
      ...scanner,
      csrfSecret: moving.csrf_secret,
      hasScreens: moving.has_screens === 1,
      staffId: moving.staff_id,
      staffSince: moving.staff_since,
      staffAuthEpoch: moving.staff_auth_epoch,
      staffSeenAt: moving.staff_seen_at,
      staffConfirmedAt: moving.staff_confirmed_at,
      staffUntil: moving.staff_until,
    },
    ...(staffMatters ? { staff: (results[1]?.results?.[0] as StaffRaw | undefined) ?? null } : {}),
  };
}
