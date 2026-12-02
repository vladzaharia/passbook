import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { type Check, epochIs, exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import { consumeSun, type SunSeen, sunFreshCheck } from '../nfc/repo-sun.ts';
import { badgePassVisibleCheck } from './repo-badge-reads.ts';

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
  /** The tag binding a tag read went through; null for a code. Still active at commit (L7). */
  bindingId: string | null;
}

/** A Secure read's counter: the tag and the counter, keyset and key version that proved it. */
export interface BadgeSunUse {
  tagId: string;
  seen: SunSeen;
}

/** A resolved badge's commit. It has no checks or writer of its own: `badgeCommitGrant` builds both. */
export interface BadgeCommit<S extends BadgeSunUse | null = BadgeSunUse | null> extends BadgeFence {
  sun: S;
}

declare const committed: unique symbol;
/**
 * What `badgeCommitGrant` returns: a grant opened with the commit's checks and holding its statements.
 * BL5's sign-in and challenge writers take one, so a commit that skips the checks or the counter update
 * does not compile.
 */
export interface BadgeCommitted {
  readonly [committed]: true;
  g: Grant;
  /** A Secure read's conditional counter update; empty otherwise. Already in `g`. */
  statements: GrantedStatement[];
}

export function badgeCommit<S extends BadgeSunUse | null>(
  fence: BadgeFence,
  sun: S,
): BadgeCommit<S> {
  return { ...fence, sun };
}

/** Link active, staff epoch and PIN, pass visible at its generations, binding active, org and policy revision, SUN fresh. */
function commitChecks(c: BadgeCommit): Check[] {
  return [
    rowIs('scan_staff_badges', c.linkId, { ended_at: null, pass_id: c.passId }, 'stale'),
    rowIs(
      'scan_staff',
      c.staffId,
      { auth_epoch: c.staffEpoch, disabled_at: null, badge_pin_set_at: c.badgePinSetAt },
      'staff',
    ),
    badgePassVisibleCheck(c.passId, c.credentialGeneration, c.lifecycleGeneration),
    ...(c.bindingId
      ? [exactlyOne('tag_bindings', { id: c.bindingId, ended_at: null }, 'tag_id', 'stale')]
      : []),
    rowIs('orgs', c.orgId, { status: 'active' }, 'org'),
    epochIs('orgs', c.orgId, 'config_revision', c.configRevision),
    ...(c.sun ? sunFreshCheck(c.sun.tagId, c.sun.seen) : []),
  ];
}

/**
 * The one way to commit a badge read (L5): `open` builds the acting grant with these checks plus its own,
 * then the commit's statements go in it. A Secure read is good until a newer counter of the same tag is
 * used (`sunStale`: counter strictly above the stored one, same keyset, key version not lower; a gap over
 * `SUN_GAP` only logs). There is no time bound, so the first batch that acts on a read must commit it:
 * `sunFreshCheck` refuses that batch if the counter moved, and `consumeSun` moves it.
 */
export function badgeCommitGrant(
  commit: BadgeCommit,
  open: (checks: Check[]) => Grant,
  now: number,
): BadgeCommitted {
  const g = open(commitChecks(commit));
  const statements = commit.sun ? [consumeSun(g, commit.sun.tagId, commit.sun.seen, now)] : [];
  return { g, statements } as unknown as BadgeCommitted;
}
