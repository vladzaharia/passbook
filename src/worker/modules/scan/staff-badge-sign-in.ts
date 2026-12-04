import type { z } from 'zod';
import type { BadgeFactor } from '../../../shared/contracts/assurance.ts';
import {
  BADGE_LIMITS,
  type BadgePinRequiredSchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { bump } from '../../platform/counters.ts';
import { AppError, ForbiddenError, RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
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
  reserveKioskPinStepBudget,
} from './kiosk-badge-budget.ts';
import {
  type BadgeChallengeRow,
  badgeChallengeStmt,
  consumeBadgeChallenge,
  peekBadgeChallenge,
  takeBadgeChallengeTry,
} from './repo-badge-challenges.ts';
import { fenceOfBadge } from './repo-badge-fence.ts';
import { type ScannerRow, scannerEpochsOf } from './repo-device.ts';
import { badgeBindGrant } from './repo-device-badge-bind.ts';
import { getStaff } from './repo-staff.ts';
import { scanEpochsOf } from './scan-epochs.ts';
import { scannerRefusal } from './scanner-credential-lost.ts';
import { verifyBadgePin } from './staff-badge-pin.ts';
import { requireSignIn, staffSession } from './staff-session.ts';
import { checkSignInFence } from './staff-sign-in-fence.ts';

export type BadgePinRequired = z.infer<typeof BadgePinRequiredSchema>;

/** The one answer to every refusal of a badge: it says nothing of the person, the pass or the level. */
export const notAccepted = (): ForbiddenError =>
  new ForbiddenError("This badge can't sign in here.", 'BADGE_NOT_ACCEPTED');

/** A refused read answers `notAccepted`, except a code whose step was already read: that one asks for the next code. */
export const badgeRefusal = (refusal: { code: string }): AppError =>
  refusal.code === 'BADGE_CODE_USED'
    ? new AppError('BADGE_CODE_USED', 409, 'That code was already used. Scan the next one.')
    : notAccepted();

/** A kiosk takes no badge step-up or override: the allowlist refuses it, and so does the service. Only its sign-in is open. */
export const refuseKiosk = (scanner: { deviceRole?: unknown } | null | undefined): void => {
  if (isKioskRole(scanner?.deviceRole))
    throw new ForbiddenError('A kiosk cannot do this.', 'KIOSK_NOT_ALLOWED');
};

const challengeInvalid = (): AppError =>
  new AppError('BADGE_CHALLENGE_INVALID', 400, 'Scan the badge again.');

export type BadgeSignInResult =
  | { kind: 'session'; session: ScanSession }
  | { kind: 'pin'; body: BadgePinRequired };

/** Badge reads per device per window: every read counts, a refusal included. */
export async function limitBadgeReads(ctx: ServiceContext, scannerId: string): Promise<void> {
  const now = ctx.clock.now();
  const window = BADGE_LIMITS.readsWindowMs;
  const start = now - (now % window);
  const used = await bump(ctx.env.DB, `badge-read:${scannerId}`, start);
  if (used > BADGE_LIMITS.readsPerDevice)
    throw new RateLimitedError(Math.max(1, Math.ceil((start + window - now) / 1000)));
}

/** The cause goes to the audit row and the log, never to the client. */
export async function auditBadgeRefusal(
  ctx: ServiceContext,
  actor: ScanActor,
  action: string,
  refusal: { code: string; cause: string },
): Promise<void> {
  const scannerId = actor.scanner?.id ?? null;
  await ctx.env.DB.batch([
    auditStmt(ctx.env.DB, ctx, {
      orgId: actor.orgId,
      actorType: 'scanner',
      actorId: scannerId,
      action,
      targetType: 'scanner',
      targetId: scannerId,
      detail: { code: refusal.code, cause: refusal.cause },
    }),
  ]).catch((error: unknown) => {
    ctx.log.error('scan.badge_audit_failed', {
      orgId: actor.orgId,
      code: error instanceof AppError ? error.code : 'AUDIT_FAILED',
    });
  });
}

/** Binds the badge's person to this device; the session is read back as committed. */
async function bind(
  ctx: ServiceContext,
  actor: ScanActor,
  commit: BadgeCommit,
  level: Parameters<typeof badgeBindGrant>[2]['level'],
  rehash: Parameters<typeof badgeBindGrant>[2]['rehash'],
): Promise<ScanSession> {
  const scanner = actor.scanner;
  if (!scanner) throw notAccepted();
  const bound = actor.scanningSession;
  const sessionEpoch = scanEpochsOf(actor)?.session;
  const done = badgeBindGrant(ctx, scanner, {
    commit,
    level,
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
  purpose: 'sign_in' | 'step_up',
): Promise<BadgePinRequired> {
  const scanner = actor.scanner;
  if (!scanner) throw notAccepted();
  const now = ctx.clock.now();
  const id = ctx.ids.token();
  const insert = badgeChallengeStmt(ctx.env.DB, actor.orgId, {
    id,
    scannerId: scanner.id,
    staffId: resolved.staffId,
    badgeId: resolved.badgeId,
    purpose,
    factor: resolved.factor,
    fence: {
      bindingId: resolved.commit.bindingId,
      credentialGeneration: resolved.commit.credentialGeneration,
      lifecycleGeneration: resolved.commit.lifecycleGeneration,
      configRevision: resolved.commit.configRevision,
    },
    now,
    ttlMs: BADGE_LIMITS.challengeMs,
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
  return { code: 'BADGE_PIN_REQUIRED', challenge: id, expiresAt: now + BADGE_LIMITS.challengeMs };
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
): Promise<BadgeSignInResult> {
  const scanner = requireSignIn(actor);
  await requireKioskStaffOn(ctx, scanner);
  await limitBadgeReads(ctx, scanner.id);
  // A kiosk is public: every read spends its wrong-attempt budget until it signs someone in.
  if (!isKioskRole(scanner.deviceRole)) return signInWithBadgeRead(ctx, actor, scanner, read);
  const refund = await reserveKioskBadgeReadBudget(ctx, scanner);
  const done = await signInWithBadgeRead(ctx, actor, scanner, read);
  await refundKioskBudget(ctx, actor, scanner, refund);
  return done;
}

async function signInWithBadgeRead(
  ctx: ServiceContext,
  actor: ScanActor,
  scanner: ScannerRow,
  read: unknown,
): Promise<BadgeSignInResult> {
  const policyRead = await readBadgePolicy(ctx, actor.orgId);
  const resolved = await resolveBadgeRead(
    ctx,
    { orgId: actor.orgId, mode: actor.mode, actorKey: `scanner:${scanner.id}`, burnAs: actor },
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
  if (needed === 'personal')
    return { kind: 'pin', body: await issueBadgeChallenge(ctx, actor, resolved, 'sign_in') };
  const level = checkLevel(
    { factor: resolved.factor, pin: 'none' },
    'signIn',
    policyRead.policy,
    floor,
  );
  if (!level.ok) throw notAccepted();
  return { kind: 'session', session: await bind(ctx, actor, resolved.commit, level.level, null) };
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

/**
 * `POST /scan/staff/badge/pin`: the challenge and the personal PIN. The challenge is single use and
 * belongs to this device, person and purpose; the PIN is counted on the D16 caps, a miss included.
 * The commit is rebuilt from the rows: the counter of a Secure read was spent at the first read.
 */
export async function signInWithBadgePin(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { challenge: string; pin: string },
): Promise<ScanSession> {
  const scanner = requireSignIn(actor);
  await requireKioskStaffOn(ctx, scanner);
  const now = ctx.clock.now();
  const row = await peekBadgeChallenge(ctx.env.DB, actor.orgId, scanner.id, input.challenge, now);
  if (row?.purpose !== 'sign_in' || !row.staffId || !row.badgeId || !row.factor)
    throw challengeInvalid();
  if (!(await takeBadgeChallengeTry(ctx.env.DB, actor.orgId, scanner.id, row.id, now)))
    throw challengeInvalid();
  // On a kiosk a wrong PIN also spends the kiosk's PIN budgets; only a bound session gives the slot back.
  const refund = isKioskRole(scanner.deviceRole)
    ? await reserveKioskPinStepBudget(ctx, scanner)
    : null;
  const verified = await verifyBadgePin(
    ctx,
    { orgId: actor.orgId, scannerId: scanner.id, staffId: row.staffId },
    input.pin,
  );
  const taken = await consumeBadgeChallenge(ctx.env.DB, actor.orgId, {
    id: row.id,
    scannerId: scanner.id,
    purpose: 'sign_in',
    now: ctx.clock.now(),
    staffId: row.staffId,
    requestHash: null,
  });
  if (!taken) throw challengeInvalid();
  const policyRead = await readBadgePolicy(ctx, actor.orgId);
  const staff = await getStaff(ctx.env.DB, actor.orgId, row.staffId);
  const commit = await commitOfChallenge(ctx, actor, taken);
  if (!staff || !commit || commit.staffId !== row.staffId) throw notAccepted();
  await checkSignInFence(ctx, scanner, staff);
  const factor: BadgeFactor = row.factor;
  const level = checkLevel(
    { factor, pin: 'personal' },
    'signIn',
    policyRead.policy,
    kioskFloor(scanner),
  );
  if (!level.ok) throw notAccepted();
  const session = await bind(ctx, actor, commit, level.level, verified.rehash);
  if (refund) await refundKioskBudget(ctx, actor, scanner, refund);
  return session;
}
