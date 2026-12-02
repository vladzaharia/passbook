import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { type Check, epochIs, rowIs } from '../../platform/authority-checks.ts';
import { consumeSun, type SunSeen, sunFreshCheck } from '../nfc/repo-sun.ts';

/** What the resolve read and the commit must find unchanged (review-bl4 "What BL5 must be told"). */
export interface BadgeFence {
  orgId: string;
  linkId: string;
  /** The link's `created_at`: a tag counts only if bound strictly before it (H1). */
  linkCreatedAt: number;
  staffId: string;
  staffEpoch: number;
  /** The staff member's personal PIN time; null when none is set. */
  badgePinSetAt: number | null;
  passId: string;
  credentialGeneration: number;
  lifecycleGeneration: number;
  /** The org `config_revision` the badge policy was read at (BL8 `readBadgePolicy`). */
  configRevision: number;
}

/** A Secure read's counter: the tag and the counter, keyset and key version that proved it. */
export interface BadgeSunUse {
  tagId: string;
  seen: SunSeen;
}

declare const written: unique symbol;
/**
 * What `write` returns: the commit's statements are in the grant. BL5's sign-in and challenge writers take
 * one, so a commit that skips the counter update does not compile.
 */
export interface BadgeCommitWritten {
  readonly [written]: true;
  statements: GrantedStatement[];
}

export interface BadgeCommit<S extends BadgeSunUse | null = BadgeSunUse | null> extends BadgeFence {
  sun: S;
  /** For the commit grant's `checks`: link active, staff epoch and PIN, pass generations, org active and policy revision, SUN fresh. */
  checks: Check[];
  /** Puts the commit's statements in the grant: a Secure read's conditional counter update. */
  write(g: Grant, now: number): BadgeCommitWritten;
}

/**
 * The commit a resolved badge carries. A Secure read is good until a newer counter of the same tag is
 * used (`sunStale`: counter strictly above the stored one, same keyset, key version not lower; a gap over
 * `SUN_GAP` only logs). There is no time bound in the SUN rules, so the read must be consumed in the batch
 * that first acts on it: `checks` refuse that batch if the counter moved, and `write` moves it.
 */
export function badgeCommit<S extends BadgeSunUse | null>(
  fence: BadgeFence,
  sun: S,
): BadgeCommit<S> {
  const checks: Check[] = [
    rowIs('scan_staff_badges', fence.linkId, { ended_at: null, pass_id: fence.passId }, 'stale'),
    rowIs(
      'scan_staff',
      fence.staffId,
      { auth_epoch: fence.staffEpoch, disabled_at: null, badge_pin_set_at: fence.badgePinSetAt },
      'staff',
    ),
    rowIs(
      'passes',
      fence.passId,
      {
        credential_generation: fence.credentialGeneration,
        lifecycle_generation: fence.lifecycleGeneration,
      },
      'stale',
    ),
    rowIs('orgs', fence.orgId, { status: 'active' }, 'org'),
    epochIs('orgs', fence.orgId, 'config_revision', fence.configRevision),
    ...(sun ? sunFreshCheck(sun.tagId, sun.seen) : []),
  ];
  return {
    ...fence,
    sun,
    checks,
    write(g, now) {
      const statements = sun ? [consumeSun(g, sun.tagId, sun.seen, now)] : [];
      return { statements } as unknown as BadgeCommitWritten;
    },
  };
}
