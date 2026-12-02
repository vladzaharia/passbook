import { stmt } from '../../platform/db.ts';
import { cacheEvict, type GuardCacheEntry } from './guard-cache.ts';
import { scannerEpochsOf } from './repo-device.ts';
import { type GuardReads, readGuard } from './repo-guard.ts';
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
}

/**
 * What a hit still reads per request: the scanner's revocation, epochs and org status, and the staff
 * binding with its row. The rest of the guard's batch is served from the entry. A route whose claim
 * grant re-checks all of that in SQL, on a device with no staff sign-in, reads nothing.
 */
export async function revalidateHit(
  db: D1Database,
  hash: string,
  entry: GuardCacheEntry,
  options: { grant?: boolean },
): Promise<GuardReads | null> {
  const { scanner } = entry.reads;
  const staffMatters = scanner.kind !== 'terminal' && entry.staffSignIn !== false;
  if (options.grant && !staffMatters) return entry.reads;
  const statements = [
    stmt(
      db,
      `SELECT revoked_at, credential_epoch, config_epoch, staff_id, staff_since, staff_auth_epoch,
         staff_seen_at, staff_confirmed_at, staff_until,
         (SELECT status FROM orgs WHERE orgs.id=scanners.org_id) AS org_status
         FROM scanners WHERE id = ?`,
      [scanner.id],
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
    moving.config_epoch !== epochs.config
  ) {
    // What a miss would read and refuse with.
    cacheEvict(hash);
    return readGuard(db, 'id', scanner.id);
  }
  return {
    ...entry.reads,
    scanner: {
      ...scanner,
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
