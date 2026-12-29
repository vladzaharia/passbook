import type { z } from 'zod';
import {
  BADGE_LIMITS,
  type BadgePinRequiredSchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { badgeSignInEventStmt } from '../events/repo-badge-sign-in.ts';
import { cancelAdmitOnAct } from '../kiosk/handles.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { type BadgeCommit, badgeCommit, badgeCommitGrant } from './badge-commit.ts';
import { checkLevel, pinNeeded } from './badge-level.ts';
import { type ResolvedBadge, resolveBadgeRead } from './badge-resolve.ts';
import {
  kioskFloor,
  refundKioskBudget,
  requireKioskStaffOn,
  reserveKioskBadgeReadBudget,
} from './kiosk-badge-budget.ts';
import { type BadgeChallengeRow, badgeChallengeStmt } from './repo-badge-challenges.ts';
import { fenceOfBadge } from './repo-badge-fence.ts';
import { type ScannerRow, scannerEpochsOf } from './repo-device.ts';
import { badgeBindGrant } from './repo-device-badge-bind.ts';
import { getStaff } from './repo-staff.ts';
import { scanEpochsOf } from './scan-epochs.ts';
import { scannerRefusal } from './scanner-credential-lost.ts';
import {
  auditBadgeRefusal,
  badgeRefusal,
  limitBadgeReads,
  notAccepted,
} from './staff-badge-refusals.ts';
import { requireSignIn, staffSession } from './staff-session.ts';
import { checkSignInFence } from './staff-sign-in-fence.ts';

export type BadgePinRequired = z.infer<typeof BadgePinRequiredSchema>;

export const challengeInvalid = (): AppError =>
  new AppError('BADGE_CHALLENGE_INVALID', 400, 'Scan the badge again.');

export type BadgeSignInResult =
  | { kind: 'session'; session: ScanSession }
  | { kind: 'pin'; body: BadgePinRequired };

/** Binds the badge's person to this device; the session is read back as committed. */
export async function bind(
  ctx: ServiceContext,
  actor: ScanActor,
  commit: BadgeCommit,
  level: Parameters<typeof badgeBindGrant>[2]['level'],
  via: Parameters<typeof badgeBindGrant>[2]['via'],
  rehash: Parameters<typeof badgeBindGrant>[2]['rehash'],
): Promise<ScanSession> {
  const scanner = actor.scanner;
  if (!scanner) throw notAccepted();
  const bound = actor.scanningSession;
  const sessionEpoch = scanEpochsOf(actor)?.session;
  const done = badgeBindGrant(ctx, scanner, {
    commit,
    level,
    via,
    session: bound && sessionEpoch ? { id: bound.id, configEpoch: sessionEpoch.config } : undefined,
    rehash,
  });
  try {
    const at = ctx.clock.now();
    const firstSignIn = badgeSignInEventStmt(ctx.env.DB, {
      id: ctx.ids.ordered(at),
      orgId: commit.orgId,
      passId: commit.passId,
      mode: scanner.mode,
      badgeId: commit.linkId,
      at,
    });
    await grantedBatchWith(ctx.env.DB, [done.g], [], [firstSignIn]);
  } catch (error) {
    const refused = await scannerRefusal(ctx, actor, error);
    if (refused instanceof AppError && refused.code === 'BADGE_NOT_ACCEPTED') throw notAccepted();
    throw refused;
  }
  // Staff at the screen end a pending remote admit, so a late grant never greets the next guest (K-D18).
  if (isKioskRole(scanner.deviceRole)) await cancelAdmitOnAct(ctx, actor);
  return staffSession(ctx, actor);
}

/**
 * Issues the challenge for a read that needs the personal PIN. It is bound to this device, person,
 * badge, factor and purpose; a Secure read's counter is spent in the same batch, so a replay of the
 * read cannot ask again.
 */
export async function issueBadgeChallenge(
  ctx: ServiceContext,
  actor: ScanActor,
  resolved: ResolvedBadge,
  purpose: 'sign_in' | 'step_up' | 'override',
  /** An `override` challenge made for one action: its hash and lifetime. */
  bound?: { requestHash: string; ttlMs: number },
): Promise<BadgePinRequired> {
  const scanner = actor.scanner;
  if (!scanner) throw notAccepted();
  const now = ctx.clock.now();
  const ttlMs = bound?.ttlMs ?? BADGE_LIMITS.challengeMs;
  const id = ctx.ids.token();
  const insert = badgeChallengeStmt(ctx.env.DB, actor.orgId, {
    id,
    scannerId: scanner.id,
    staffId: resolved.staffId,
    badgeId: resolved.badgeId,
    purpose,
    factor: resolved.factor,
    requestHash: bound?.requestHash,
    fence: {
      bindingId: resolved.commit.bindingId,
      credentialGeneration: resolved.commit.credentialGeneration,
      lifecycleGeneration: resolved.commit.lifecycleGeneration,
      configRevision: resolved.commit.configRevision,
    },
    now,
    ttlMs,
  });
  const epochs = scannerEpochsOf(scanner);
  const done = badgeCommitGrant(
    resolved.commit,
    (checks) =>
      grant(ctx, {
        purpose: 'org_mode.scan.staff.badge_challenge',
        principal: { kind: 'scanner', scannerId: scanner.id, credentialEpoch: epochs.credential },
        checks,
        target: resolved.staffId,
        codes: {
          stale: 'BADGE_NOT_ACCEPTED',
          staff: 'BADGE_NOT_ACCEPTED',
          org: 'BADGE_NOT_ACCEPTED',
        },
      }),
    now,
  );
  try {
    await grantedBatchWith(ctx.env.DB, [done.g], [], [insert]);
  } catch (error) {
    if (error instanceof AppError && error.code === 'BADGE_NOT_ACCEPTED') throw notAccepted();
    throw error;
  }
  return { code: 'BADGE_PIN_REQUIRED', challenge: id, expiresAt: now + ttlMs };
}

/**
 * `POST /scan/staff/badge`: a read of a badge signs its person in. Anything that is not a badge of an
 * enabled person who may sign in here is one refusal. A badge that needs the personal PIN to reach the
 * sign-in level answers with a challenge instead.
 */
export async function signInWithBadge(
  ctx: ServiceContext,
  actor: ScanActor,
  read: unknown,
  requirePersonalPin = false,
): Promise<BadgeSignInResult> {
  const scanner = requireSignIn(actor);
  await requireKioskStaffOn(ctx, scanner);
  await limitBadgeReads(ctx, scanner.id);
  // A kiosk is public: every read spends its wrong-attempt budget until it signs someone in.
  if (!isKioskRole(scanner.deviceRole))
    return signInWithBadgeRead(ctx, actor, scanner, read, requirePersonalPin);
  const refund = await reserveKioskBadgeReadBudget(ctx, scanner);
  const done = await signInWithBadgeRead(ctx, actor, scanner, read, requirePersonalPin);
  await refundKioskBudget(ctx, actor, scanner, refund);
  return done;
}

async function signInWithBadgeRead(
  ctx: ServiceContext,
  actor: ScanActor,
  scanner: ScannerRow,
  read: unknown,
  requirePersonalPin: boolean,
): Promise<BadgeSignInResult> {
  const policyRead = await readBadgePolicy(ctx, actor.orgId);
  const resolved = await resolveBadgeRead(
    ctx,
    {
      orgId: actor.orgId,
      mode: actor.mode,
      actorKey: `scanner:${scanner.id}`,
      burnAs: actor,
      deviceRole: scanner.deviceRole,
    },
    read,
    policyRead,
  );
  if (!resolved.ok) {
    await auditBadgeRefusal(ctx, actor, 'scan.badge_sign_in_refused', resolved);
    throw badgeRefusal(resolved);
  }
  const staff = await getStaff(ctx.env.DB, actor.orgId, resolved.staffId);
  if (!staff) throw notAccepted();
  await checkSignInFence(ctx, scanner, staff);
  const floor = kioskFloor(scanner);
  const needed = pinNeeded(
    resolved.factor,
    'signIn',
    policyRead.policy,
    resolved.hasPersonalPin,
    floor,
  );
  if (needed === null) {
    await auditBadgeRefusal(ctx, actor, 'scan.badge_sign_in_refused', {
      code: 'LEVEL_TOO_LOW',
      cause: 'level_too_low',
    });
    throw notAccepted();
  }
  if (requirePersonalPin && !resolved.hasPersonalPin) throw notAccepted();
  if (needed === 'personal' || requirePersonalPin)
    return { kind: 'pin', body: await issueBadgeChallenge(ctx, actor, resolved, 'sign_in') };
  const level = checkLevel(
    { factor: resolved.factor, pin: 'none' },
    'signIn',
    policyRead.policy,
    floor,
  );
  if (!level.ok) throw notAccepted();
  return {
    kind: 'session',
    session: await bind(
      ctx,
      actor,
      resolved.commit,
      level.level,
      { factor: resolved.factor, pin: null },
      null,
    ),
  };
}

/**
 * The commit of a consumed challenge: the live rows for the person, the pass and the link, with what
 * the first read fenced on (tag binding, generations, policy revision) in place of a fresh read, so a
 * change since the read refuses the commit. Null when the link ended or the pass no longer counts.
 */
export async function commitOfChallenge(
  ctx: ServiceContext,
  actor: ScanActor,
  row: BadgeChallengeRow,
): Promise<BadgeCommit | null> {
  if (!row.badgeId || !row.fence) throw challengeInvalid();
  const live = await fenceOfBadge(ctx, actor, row.badgeId, row.fence.configRevision);
  return live ? badgeCommit({ ...live, ...row.fence }, null) : null;
}
