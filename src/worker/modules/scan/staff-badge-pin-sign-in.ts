import type { BadgeFactor } from '../../../shared/contracts/assurance.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { checkLevel } from './badge-level.ts';
import {
  kioskFloor,
  refundKioskBudget,
  requireKioskStaffOn,
  reserveKioskPinStepBudget,
} from './kiosk-badge-budget.ts';
import {
  consumeBadgeChallenge,
  peekBadgeChallenge,
  takeBadgeChallengeTry,
} from './repo-badge-challenges.ts';
import { getStaff } from './repo-staff.ts';
import { verifyBadgePin } from './staff-badge-pin.ts';
import { notAccepted } from './staff-badge-refusals.ts';
import { bind, challengeInvalid, commitOfChallenge } from './staff-badge-sign-in.ts';
import { requireSignIn } from './staff-session.ts';
import { checkSignInFence } from './staff-sign-in-fence.ts';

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
  const staff = await getStaff(ctx.env.DB, actor.orgId, row.staffId, actor.mode);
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
  const session = await bind(
    ctx,
    actor,
    commit,
    level.level,
    { factor, pin: 'personal' },
    verified.rehash,
  );
  if (refund) await refundKioskBudget(ctx, actor, scanner, refund);
  return session;
}
