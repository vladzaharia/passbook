import type { z } from 'zod';
import type { BadgeFactor } from '../../../shared/contracts/assurance.ts';
import {
  SCREEN_ACT_TTL_MS,
  type ScreenAct,
  type ScreenActDoneSchema,
  type ScreenActGrantSchema,
  type ScreenActPinSchema,
  type ScreenActReadSchema,
  type ScreenActRedeemSchema,
} from '../../../shared/contracts/scan-screen-act.ts';
import { isCustomerRole } from '../../../shared/scan-roles.ts';
import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { AppError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { badgeCommitGrant } from './badge-commit.ts';
import { checkLevel, pinNeeded } from './badge-level.ts';
import { type ResolvedBadge, resolveBadgeRead } from './badge-resolve.ts';
import {
  refundKioskBudget,
  reserveKioskBadgeReadBudget,
  reserveKioskPinStepBudget,
} from './kiosk-badge-budget.ts';
import {
  type BadgeChallengeRow,
  consumeBadgeChallenge,
  peekBadgeChallenge,
  takeBadgeChallengeTry,
} from './repo-badge-challenges.ts';
import { type ScannerRow, scannerEpochsOf } from './repo-device.ts';
import { pinOnlyOff } from './repo-pin-only.ts';
import { getStaff, type ScanStaffRow } from './repo-staff.ts';
import { ROLE_RANK } from './rules.ts';
import { verifyBadgePin } from './staff-badge-pin.ts';
import {
  auditBadgeRefusal,
  badgeRefusal,
  limitBadgeReads,
  notAccepted,
} from './staff-badge-refusals.ts';
import { challengeInvalid, commitOfChallenge, issueBadgeChallenge } from './staff-badge-sign-in.ts';
import { checkSignInFence } from './staff-sign-in-fence.ts';

type Grant = z.infer<typeof ScreenActGrantSchema>;
type Kind = 'screen_act' | 'screen_act_pinned';

/** Lowest role that may do a screen act. */
const MIN_ROLE = 'desk' as const;
/** A customer screen is public: whatever the org's level says, a badge there needs at least Medium. */
const FLOOR = 'medium' as const;

/** The grant is bound to this device and this one act: not to a scan, a person or a session. */
const hashOf = (kind: Kind, act: ScreenAct, scannerId: string) =>
  sha256Hex(JSON.stringify([kind, act, scannerId]));

/** Only a customer screen takes these steps; every other device role, a Staff device included, is refused. */
function screenOf(actor: ScanActor): ScannerRow {
  if (!actor.scanner || !isCustomerRole(actor.scanner.deviceRole) || actor.terminal)
    throw new ForbiddenError('This device cannot do this.', 'SCREEN_ACT_NOT_ALLOWED');
  return actor.scanner;
}

/** The device's sign-in policy for this person (practice, ceiling, owner) and the org's lockout switch; every miss is the one neutral refusal. */
async function requireDevicePolicy(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staff: ScanStaffRow,
): Promise<void> {
  if (await pinOnlyOff(ctx.env.DB, scanner.orgId)) throw notAccepted();
  try {
    await checkSignInFence(ctx, scanner, staff);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    // The fence audits and logs its own refusal; the screen learns nothing of it.
    throw alreadyAudited(notAccepted());
  }
}

/** Errors whose refusal row is already written, so `audited` adds none. */
const auditedErrors = new WeakSet<Error>();
const alreadyAudited = <E extends Error>(error: E): E => {
  auditedErrors.add(error);
  return error;
};

const policyOf = (ctx: ServiceContext, actor: ScanActor) => readBadgePolicy(ctx, actor.orgId);

/** Refusals are audited with ids and codes only: no read, PIN or grant is ever written. */
const refusal = (
  ctx: ServiceContext,
  actor: ScanActor,
  act: ScreenAct | null,
  r: { code: string; cause: string },
) => auditBadgeRefusal(ctx, actor, 'scan.screen.act_refused', { ...r, cause: `${act}:${r.cause}` });

async function audited<T>(
  ctx: ServiceContext,
  actor: ScanActor,
  act: ScreenAct | null,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError && error.code !== 'RATE_LIMITED' && !auditedErrors.has(error))
      await refusal(ctx, actor, act, { code: error.code, cause: 'refused' });
    throw error;
  }
}

/** Step 1: a badge read for one act. A read that meets the level gets the grant; one that needs the personal PIN is asked for it. */
export function readForAct(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof ScreenActReadSchema>,
): Promise<Grant> {
  return audited(ctx, actor, body.act, async () => {
    const scanner = screenOf(actor);
    await limitBadgeReads(ctx, scanner.id);
    const refund = await reserveKioskBadgeReadBudget(ctx, scanner);
    const policy = await policyOf(ctx, actor);
    const resolved = await resolveBadgeRead(
      ctx,
      {
        orgId: actor.orgId,
        mode: actor.mode,
        actorKey: `scanner:${scanner.id}`,
        burnAs: actor,
        deviceRole: scanner.deviceRole,
      },
      body.read,
      policy,
    );
    if (!resolved.ok) throw badgeRefusal(resolved);
    const staff = await getStaff(ctx.env.DB, actor.orgId, resolved.staffId, actor.mode);
    if (!staff || staff.disabledAt !== null || ROLE_RANK[staff.role] < ROLE_RANK[MIN_ROLE])
      throw notAccepted();
    await requireDevicePolicy(ctx, scanner, staff);
    const needed = pinNeeded(
      resolved.factor,
      'signIn',
      policy.policy,
      resolved.hasPersonalPin,
      FLOOR,
    );
    if (needed === null) {
      await refusal(ctx, actor, body.act, { code: 'LEVEL_TOO_LOW', cause: 'level_too_low' });
      throw alreadyAudited(notAccepted());
    }
    const { challenge, expiresAt } = await issueBadgeChallenge(ctx, actor, resolved, 'override', {
      requestHash: await hashOf('screen_act', body.act, scanner.id),
      ttlMs: SCREEN_ACT_TTL_MS,
    });
    await refundKioskBudget(ctx, actor, scanner, refund);
    return { grant: challenge, expiresAt, ...(needed === 'personal' ? { needsPin: true } : {}) };
  });
}

/** What a live grant row is, once it is known to be this screen's: its kind, and whether its factor may take this step. */
async function openGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  scanner: ScannerRow,
  grant: string,
  act: ScreenAct,
  step: 'pin' | 'redeem',
): Promise<{ row: BadgeChallengeRow; now: number; pinned: boolean }> {
  const now = ctx.clock.now();
  const row = await peekBadgeChallenge(ctx.env.DB, actor.orgId, scanner.id, grant, now);
  if (row?.purpose !== 'override' || !row.staffId || !row.factor) throw challengeInvalid();
  const [plain, pinnedHash] = await Promise.all([
    hashOf('screen_act', act, scanner.id),
    hashOf('screen_act_pinned', act, scanner.id),
  ]);
  const pinned = row.requestHash === pinnedHash;
  if (row.requestHash !== plain && !pinned) throw challengeInvalid();
  const { policy } = await policyOf(ctx, actor);
  if (!policy.enabled) throw challengeInvalid();
  const factor: BadgeFactor = row.factor;
  const alone = checkLevel({ factor, pin: 'none' }, 'signIn', policy, FLOOR).ok;
  const withPin = checkLevel({ factor, pin: 'personal' }, 'signIn', policy, FLOOR).ok;
  // A plain grant redeems only a read that met the level alone; the PIN step takes only one that did not.
  const allowed = step === 'pin' ? !pinned && !alone && withPin : pinned ? withPin : alone;
  if (!allowed) throw challengeInvalid();
  return { row, now, pinned };
}

const consume = (
  ctx: ServiceContext,
  actor: ScanActor,
  scanner: ScannerRow,
  row: BadgeChallengeRow,
) =>
  consumeBadgeChallenge(ctx.env.DB, actor.orgId, {
    id: row.id,
    scannerId: scanner.id,
    purpose: 'override',
    now: ctx.clock.now(),
    staffId: row.staffId,
    requestHash: row.requestHash,
  });

/** Step 1b: the personal PIN. A right PIN trades the grant for a new one that redeems. */
export function pinForAct(
  ctx: ServiceContext,
  actor: ScanActor,
  act: ScreenAct,
  body: z.infer<typeof ScreenActPinSchema>,
): Promise<Grant> {
  return audited(ctx, actor, act, async () => {
    const scanner = screenOf(actor);
    await limitBadgeReads(ctx, scanner.id);
    const { row, now } = await openGrant(ctx, actor, scanner, body.grant, act, 'pin');
    if (!row.staffId || !row.badgeId) throw challengeInvalid();
    if (!(await takeBadgeChallengeTry(ctx.env.DB, actor.orgId, scanner.id, row.id, now)))
      throw challengeInvalid();
    const refund = await reserveKioskPinStepBudget(ctx, scanner);
    await verifyBadgePin(
      ctx,
      { orgId: actor.orgId, scannerId: scanner.id, staffId: row.staffId },
      body.pin,
    );
    const taken = await consume(ctx, actor, scanner, row);
    if (!taken?.factor) throw challengeInvalid();
    const commit = await commitOfChallenge(ctx, actor, taken);
    if (!commit) throw challengeInvalid();
    const resolved = {
      ok: true,
      badgeId: taken.badgeId,
      staffId: row.staffId,
      passId: commit.passId,
      hasPersonalPin: true,
      factor: taken.factor,
      commit,
    } as ResolvedBadge;
    const { challenge, expiresAt } = await issueBadgeChallenge(ctx, actor, resolved, 'override', {
      requestHash: await hashOf('screen_act_pinned', act, scanner.id),
      ttlMs: SCREEN_ACT_TTL_MS,
    });
    await refundKioskBudget(ctx, actor, scanner, refund);
    return { grant: challenge, expiresAt };
  });
}

/**
 * Step 2: the act. The grant is spent, the person is read again (enabled, still at the role, same auth
 * epoch, badge link standing) and one audit row is written. The server keeps nothing: the screen does the act.
 */
export function redeemForAct(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof ScreenActRedeemSchema>,
): Promise<z.infer<typeof ScreenActDoneSchema>> {
  return audited(ctx, actor, body.act, async () => {
    const scanner = screenOf(actor);
    await limitBadgeReads(ctx, scanner.id);
    const { row, pinned } = await openGrant(ctx, actor, scanner, body.grant, body.act, 'redeem');
    const taken = await consume(ctx, actor, scanner, row);
    if (!taken?.staffId) throw challengeInvalid();
    const staff = await getStaff(ctx.env.DB, actor.orgId, taken.staffId, actor.mode);
    const commit = await commitOfChallenge(ctx, actor, taken);
    if (
      !staff ||
      !commit ||
      staff.disabledAt !== null ||
      taken.staffAuthEpoch !== staff.authEpoch ||
      ROLE_RANK[staff.role] < ROLE_RANK[MIN_ROLE]
    )
      throw challengeInvalid();
    try {
      await requireDevicePolicy(ctx, scanner, staff);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      // Keep the one-row rule: a refusal the fence already wrote stays written.
      throw auditedErrors.has(error) ? alreadyAudited(challengeInvalid()) : challengeInvalid();
    }
    const now = ctx.clock.now();
    const epochs = scannerEpochsOf(scanner);
    // The commit's checks (link, PIN stamp, pass generations, config revision) and the audit row ride one batch.
    const done = badgeCommitGrant(
      commit,
      (checks) =>
        grant(ctx, {
          purpose: 'org_mode.scan.staff.badge_challenge',
          principal: { kind: 'scanner', scannerId: scanner.id, credentialEpoch: epochs.credential },
          checks,
          target: staff.id,
          codes: {
            stale: 'BADGE_NOT_ACCEPTED',
            staff: 'BADGE_NOT_ACCEPTED',
            org: 'BADGE_NOT_ACCEPTED',
          },
        }),
      now,
    );
    const written = auditStmt(ctx.env.DB, ctx, {
      orgId: actor.orgId,
      actorType: 'scanner',
      actorId: scanner.id,
      action: 'scan.screen.act',
      targetType: 'scanner',
      targetId: scanner.id,
      detail: {
        scannerId: scanner.id,
        staffId: staff.id,
        act: body.act,
        factor: taken.factor,
        level: pinned ? 'personal_pin' : 'badge',
      },
    });
    try {
      await grantedBatchWith(ctx.env.DB, [done.g], [], [written]);
    } catch (error) {
      if (error instanceof AppError && error.code === 'BADGE_NOT_ACCEPTED')
        throw challengeInvalid();
      throw error;
    }
    ctx.log.info('scan.screen.act', { orgId: actor.orgId, scannerId: scanner.id, code: body.act });
    return { ok: true as const, act: body.act };
  });
}
