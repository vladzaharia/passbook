import { isKioskRole } from '../../../shared/scan-roles.ts';
import { safeEqual } from '../../platform/ids.ts';
import { cacheEvict, type GuardCacheEntry } from './guard-cache.ts';
import { type ScannerRow as ScanScannerRow, scannerEpochsOf } from './repo-device.ts';
import type { GuardReads } from './repo-guard.ts';
import { hitStatements } from './repo-guard-hit.ts';
import type { StaffRaw } from './repo-staff.ts';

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
  staff_via: string | null;
  staff_factor: string | null;
  staff_pin_kind: string | null;
  staff_badge_id: string | null;
  staff_badge_credential_generation: number | null;
  staff_badge_lifecycle_generation: number | null;
  staff_level: ScanScannerRow['staffLevel'];
  staff_step_level: ScanScannerRow['staffStepLevel'];
  staff_step_seen_at: number | null;
  paused_at: number | null;
  token_hash: string | null;
  csrf_secret: string | null;
  has_screens: number;
  session_mark: string | null;
  events_mark: string | null;
  usable_mark: string | null;
}

/** What a session's divergence is judged by: its epoch, status, `updated_at` (the roster's key) and archive state. */
const sessionMarkOf = ({ session: s }: GuardReads): string | null =>
  s
    ? `${s.config_epoch}:${s.status}:${s.updated_at}:${s.archived_at ?? ''}:${s.deleted_at ?? ''}`
    : null;

/** Each event the entry holds, by id: its epoch and whether it is archived. */
const eventsMarkOf = (reads: GuardReads): string =>
  [...reads.events.values()]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((e) => `${e.id}:${e.config_epoch}:${e.archived_at ?? ''}`)
    .join('|');

/** Every template id the entry's scope names: the scanner's own list and each event's. */
const scopeTemplateIdsOf = (reads: GuardReads): string[] => [
  ...reads.scannerTemplates.map((t) => t.template_id),
  ...[...reads.eventTemplates.values()].flatMap((rows) => rows.map((t) => t.template_id)),
];

/**
 * The scope's templates that have an approved release now: an approval or a withdrawal moves no epoch,
 * but it turns the scope valid or invalid, so a hit compares it.
 */
const usableMarkOf = (reads: GuardReads): string =>
  [
    ...new Set([
      ...reads.usableTemplateIds,
      ...reads.scannerTemplates.map((t) => t.live_template_id),
      ...[...reads.eventTemplates.values()].flatMap((rows) => rows.map((t) => t.live_template_id)),
    ]),
  ]
    .filter((id): id is string => id !== null)
    .sort()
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
  // Never for a kiosk: its gate (network, allow-list, pause) must see this request's epochs and settings.
  if (options.grant && !staffMatters && !isKioskRole(scanner.deviceRole)) {
    return { ...entry.reads, scanner: { ...scanner, hasScreens: undefined } };
  }
  const statements = hitStatements(
    db,
    scanner.id,
    scanner.orgId,
    entry.reads.session?.id ?? null,
    [...entry.reads.events.keys()],
    scopeTemplateIdsOf(entry.reads),
    staffMatters,
  );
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
    (moving.events_mark ?? '') !== eventsMarkOf(entry.reads) ||
    (moving.usable_mark ?? '') !== usableMarkOf(entry.reads)
  ) {
    cacheEvict(hash);
    return null;
  }
  return {
    ...entry.reads,
    pausedAt: moving.paused_at,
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
      staffVia: moving.staff_via,
      staffFactor: moving.staff_factor,
      staffPinKind: moving.staff_pin_kind,
      staffBadgeId: moving.staff_badge_id,
      staffBadgeCredentialGeneration: moving.staff_badge_credential_generation,
      staffBadgeLifecycleGeneration: moving.staff_badge_lifecycle_generation,
      staffLevel: moving.staff_level,
      staffStepLevel: moving.staff_step_level,
      staffStepSeenAt: moving.staff_step_seen_at,
    },
    ...(staffMatters ? { staff: (results[1]?.results?.[0] as StaffRaw | undefined) ?? null } : {}),
  };
}
