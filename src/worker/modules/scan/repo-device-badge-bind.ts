import type { AssuranceLevel, BadgeFactor } from '../../../shared/contracts/assurance.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { maxNow } from '../../platform/authority-expr.ts';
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

/** A PIN verified under an older MAC root, rewritten under the current one; `from` is the hash it replaces. */
export interface PinRehash {
  hash: string;
  macVersion: number;
  from: string;
}

/**
 * The rewrite of a PIN hash onto the current MAC root, in the grant that acts on the PIN. It lands only
 * while the stored hash is the one verified, and it leaves `badge_pin_set_at` and the person's epoch alone
 * (the trigger moves the epoch for a new PIN, not for a new root).
 */
export function addPinRehash(g: Grant, staffId: string, rehash: PinRehash, now: number): void {
  g.update('scan_staff', {
    set: {
      badge_pin_hash: rehash.hash,
      badge_pin_mac_version: rehash.macVersion,
      updated_at: maxNow(now),
    },
    where: { id: staffId, badge_pin_hash: rehash.from },
    require: 'one',
  });
}

/**
 * The badge bind: the same bind a PIN sign-in writes plus the badge's own columns, under the commit's
 * checks (link, person's epoch and PIN time, pass, org, policy revision, a Secure read's counter). A
 * PIN verified against an older MAC root is rehashed in the same batch; the epoch and `badge_pin_set_at`
 * stay, so the person's other bindings stand.
 */
export function badgeBindGrant(
  ctx: ServiceContext,
  scanner: ScannerRow,
  input: {
    commit: BadgeCommit;
    level: AssuranceLevel;
    /** The factor and PIN kind the sign-in was made with; stored for the session's `assurance.via`. */
    via: { factor: BadgeFactor; pin: 'personal' | null };
    session?: { id: string; configEpoch: number } | undefined;
    rehash: PinRehash | null;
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
            ['scan', 'kiosk'],
          ),
          ...checks,
        ],
        target: commit.staffId,
        codes: BADGE_BIND_CODES,
      }),
    now,
  );
  if (input.rehash) addPinRehash(done.g, commit.staffId, input.rehash, now);
  done.g.update('scanners', {
    tag: RACE_STAFF_BIND,
    set: {
      staff_id: commit.staffId,
      staff_since: now,
      staff_auth_epoch: commit.staffEpoch,
      staff_seen_at: now,
      staff_confirmed_at: now,
      staff_until: null,
      staff_ended_by: null,
      staff_ended_at: null,
      staff_via: 'badge',
      staff_factor: input.via.factor,
      staff_pin_kind: input.via.pin,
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
