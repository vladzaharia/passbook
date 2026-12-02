import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import { grant } from '../../platform/authority.ts';
import { maxNow, scalarFrom } from '../../platform/authority-expr.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type BadgeCommit, type BadgeCommitted, badgeCommitGrant } from './badge-commit.ts';
import { RACE_STAFF_BIND } from './race-tags.ts';
import { type ScannerRow, scannerEpochsOf } from './repo-device.ts';
import { bindChecks } from './repo-device-staff.ts';

/** One code for every badge refusal at the commit; a config move keeps the staff-sign-in contract. */
export const BADGE_BIND_CODES = {
  config: 'SCAN_STAFF_CHANGED',
  lineage: 'SCAN_STAFF_CHANGED',
  stale: 'BADGE_NOT_ACCEPTED',
  staff: 'BADGE_NOT_ACCEPTED',
  org: 'BADGE_NOT_ACCEPTED',
} as const;

/**
 * The badge bind: the same bind a PIN sign-in writes plus the badge's own columns, under the commit's
 * checks (link, person's epoch and PIN time, pass, org, policy revision, a Secure read's counter). A
 * PIN verified against an older MAC root is rehashed in the same batch, before the bind reads the
 * person's epoch (the hash change moves it); `badge_pin_set_at` stays.
 */
export function badgeBindGrant(
  ctx: ServiceContext,
  scanner: ScannerRow,
  input: {
    commit: BadgeCommit;
    level: AssuranceLevel;
    session?: { id: string; configEpoch: number } | undefined;
    rehash: { hash: string; macVersion: number } | null;
  },
): BadgeCommitted {
  const { commit } = input;
  const now = ctx.clock.now();
  const epochs = scannerEpochsOf(scanner);
  const done = badgeCommitGrant(
    commit,
    (checks) =>
      grant(ctx, {
        purpose: 'org_mode.scan.staff.badge_bind',
        principal: { kind: 'scanner', scannerId: scanner.id, credentialEpoch: epochs.credential },
        checks: [
          ...bindChecks(
            scanner,
            { id: commit.staffId, authEpoch: commit.staffEpoch },
            input.session,
          ),
          ...checks,
        ],
        target: commit.staffId,
        codes: BADGE_BIND_CODES,
      }),
    now,
  );
  if (input.rehash)
    done.g.update('scan_staff', {
      set: {
        badge_pin_hash: input.rehash.hash,
        badge_pin_mac_version: input.rehash.macVersion,
        updated_at: maxNow(now),
      },
      where: { id: commit.staffId },
      require: 'one',
    });
  done.g.update('scanners', {
    tag: RACE_STAFF_BIND,
    set: {
      staff_id: commit.staffId,
      staff_since: now,
      staff_auth_epoch: input.rehash
        ? scalarFrom('scan_staff', 'auth_epoch', commit.staffId, commit.orgId)
        : commit.staffEpoch,
      staff_seen_at: now,
      staff_confirmed_at: now,
      staff_until: null,
      staff_ended_by: null,
      staff_ended_at: null,
      staff_via: 'badge',
      staff_badge_id: commit.linkId,
      staff_badge_credential_generation: commit.credentialGeneration,
      staff_badge_lifecycle_generation: commit.lifecycleGeneration,
      staff_level: input.level,
      staff_step_level: null,
      staff_step_seen_at: null,
      updated_at: maxNow(now),
    },
    where: { id: scanner.id },
    returning: ['id'],
  });
  return done;
}
