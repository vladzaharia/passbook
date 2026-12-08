import type { z } from 'zod';
import { type AssuranceLevel, meets } from '../../../shared/contracts/assurance.ts';
import type { StaffStepUpSchema } from '../../../shared/contracts/scan-badges.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { type Check, exactlyOne } from '../../platform/authority-checks.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { AppError, ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { type BadgeCommit, badgeCommitGrant } from './badge-commit.ts';
import { credentialLevel } from './badge-level.ts';
import { resolveBadgeRead } from './badge-resolve.ts';
import {
  consumeBadgeChallenge,
  peekBadgeChallenge,
  takeBadgeChallengeTry,
} from './repo-badge-challenges.ts';
import { type ScannerRow, scannerEpochsOf } from './repo-device.ts';
import { addPinRehash, type PinRehash } from './repo-device-badge-bind.ts';
import { confirmStaff } from './repo-device-staff.ts';
import { getStaff } from './repo-staff.ts';
import { scannerRefusal } from './scanner-credential-lost.ts';
import { verifyBadgePin } from './staff-badge-pin.ts';
import {
  auditBadgeRefusal,
  badgeRefusal,
  limitBadgeReads,
  notAccepted,
  refuseKiosk,
} from './staff-badge-refusals.ts';
import {
  type BadgePinRequired,
  commitOfChallenge,
  issueBadgeChallenge,
} from './staff-badge-sign-in.ts';
import { bindingLevel } from './staff-binding.ts';
import { staffSession, verifyNamedPin } from './staff-session.ts';

export type StepUpInput = z.infer<typeof StaffStepUpSchema>;
export type StepUpResult =
  | { kind: 'session'; session: ScanSession }
  | { kind: 'pin'; body: BadgePinRequired };

const STEP_CODES = {
  config: 'SCAN_STAFF_CHANGED',
  lineage: 'SCAN_STAFF_CHANGED',
  stale: 'BADGE_NOT_ACCEPTED',
  staff: 'BADGE_NOT_ACCEPTED',
  org: 'BADGE_NOT_ACCEPTED',
} as const;

const challengeInvalid = (): AppError =>
  new AppError('BADGE_CHALLENGE_INVALID', 400, 'Scan the badge again.');

/**
 * Writes the step-up on this device's row, only while the binding that asked is still the one on it.
 * The state lives on the scanner row alone: it never follows the person to another device.
 */
async function writeStep(
  ctx: ServiceContext,
  actor: ScanActor,
  level: AssuranceLevel,
  commit: BadgeCommit | null,
  rehash: PinRehash | null = null,
): Promise<ScanSession> {
  const scanner = actor.scanner;
  if (!scanner?.staffId) throw notAccepted();
  const now = ctx.clock.now();
  const epochs = scannerEpochsOf(scanner);
  const bound: Check = exactlyOne(
    'scanners',
    {
      id: scanner.id,
      staff_id: scanner.staffId,
      staff_since: scanner.staffSince,
      staff_auth_epoch: scanner.staffAuthEpoch,
    },
    undefined,
    'config',
  );
  const open = (checks: Check[]) =>
    grant(ctx, {
      purpose: 'org_mode.scan.staff.step_up',
      principal: { kind: 'scanner', scannerId: scanner.id, credentialEpoch: epochs.credential },
      checks: [bound, ...checks],
      target: scanner.id,
      codes: STEP_CODES,
    });
  const done = commit ? badgeCommitGrant(commit, open, now) : null;
  const g = done ? done.g : open([]);
  if (rehash) addPinRehash(g, scanner.staffId, rehash, now);
  g.update('scanners', {
    set: {
      staff_step_level: level,
      staff_step_seen_at: now,
      updated_at: maxNow(now),
    },
    where: { id: scanner.id },
    returning: ['id'],
  });
  try {
    await grantedBatchWith(ctx.env.DB, [g], []);
  } catch (error) {
    const refused = await scannerRefusal(ctx, actor, error);
    if (refused instanceof AppError && refused.code === 'BADGE_NOT_ACCEPTED') throw notAccepted();
    throw refused;
  }
  return staffSession(ctx, actor);
}

/**
 * `POST /scan/staff/step-up`: raise this device's binding for as long as it is used. The personal PIN
 * alone, a read of the person's own badge, or a challenge with the PIN. It holds while user actions
 * keep the idle timer running, drops after 15 minutes without one, and ends with the binding.
 */
export async function stepUp(
  ctx: ServiceContext,
  actor: ScanActor,
  input: StepUpInput,
): Promise<StepUpResult> {
  refuseKiosk(actor.scanner);
  const scanner = actor.scanner;
  if (!scanner || !actor.staff || !scanner.staffId)
    throw new ForbiddenError('Sign in first.', 'STAFF_NOT_BOUND');
  const staffId = scanner.staffId;
  const subject = { orgId: actor.orgId, scannerId: scanner.id, staffId };
  // A Manager who signed in by PIN alone raises to their role by confirming that PIN again.
  if (scanner.staffPinKind === 'door')
    return confirmDoorManager(ctx, actor, scanner, staffId, input);
  // A PIN sign-in has no badge to raise: the staff PIN's level is the level.
  if (scanner.staffVia !== 'badge')
    return { kind: 'session', session: await staffSession(ctx, actor) };
  const high: AssuranceLevel = 'high';

  if ('challenge' in input) {
    const now = ctx.clock.now();
    const row = await peekBadgeChallenge(ctx.env.DB, actor.orgId, scanner.id, input.challenge, now);
    if (row?.purpose !== 'step_up' || row.staffId !== staffId || !row.badgeId)
      throw challengeInvalid();
    if (!(await takeBadgeChallengeTry(ctx.env.DB, actor.orgId, scanner.id, row.id, now)))
      throw challengeInvalid();
    const verified = await verifyBadgePin(ctx, subject, input.pin);
    const taken = await consumeBadgeChallenge(ctx.env.DB, actor.orgId, {
      id: row.id,
      scannerId: scanner.id,
      purpose: 'step_up',
      now: ctx.clock.now(),
      staffId,
      requestHash: null,
    });
    if (!taken) throw challengeInvalid();
    const commit = await commitOfChallenge(ctx, actor, taken);
    if (!commit || commit.staffId !== staffId) throw notAccepted();
    return { kind: 'session', session: await writeStep(ctx, actor, high, commit, verified.rehash) };
  }

  if ('read' in input) {
    await limitBadgeReads(ctx, scanner.id);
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
      input.read,
      policyRead,
    );
    if (!resolved.ok) {
      await auditBadgeRefusal(ctx, actor, 'scan.badge_step_up_refused', resolved);
      throw badgeRefusal(resolved);
    }
    if (resolved.staffId !== staffId) {
      await auditBadgeRefusal(ctx, actor, 'scan.badge_step_up_refused', {
        code: 'BADGE_NOT_ACCEPTED',
        cause: 'other_person',
      });
      throw notAccepted();
    }
    if (input.pin !== undefined) {
      const verified = await verifyBadgePin(ctx, subject, input.pin);
      return {
        kind: 'session',
        session: await writeStep(ctx, actor, high, resolved.commit, verified.rehash),
      };
    }
    const have = credentialLevel({ factor: resolved.factor, pin: 'none' }, policyRead.policy);
    const now = ctx.clock.now();
    const current = bindingLevel(scanner, now) ?? have;
    if (!meets(current, have))
      return { kind: 'session', session: await writeStep(ctx, actor, have, resolved.commit) };
    if (resolved.hasPersonalPin && !meets(current, 'high'))
      return { kind: 'pin', body: await issueBadgeChallenge(ctx, actor, resolved, 'step_up') };
    throw new ForbiddenError('Nothing higher to confirm.', 'LEVEL_TOO_LOW');
  }

  const verified = await verifyBadgePin(ctx, subject, input.pin);
  return { kind: 'session', session: await writeStep(ctx, actor, high, null, verified.rehash) };
}

async function confirmDoorManager(
  ctx: ServiceContext,
  actor: ScanActor,
  scanner: ScannerRow,
  staffId: string,
  input: StepUpInput,
): Promise<StepUpResult> {
  if (!('pin' in input) || 'read' in input || 'challenge' in input || !input.pin)
    throw new ForbiddenError('Enter your PIN.', 'STAFF_PIN_REQUIRED');
  const staff = await getStaff(ctx.env.DB, actor.orgId, staffId);
  if (!staff || staff.disabledAt !== null)
    throw new ForbiddenError('Sign in first.', 'STAFF_NOT_BOUND');
  await verifyNamedPin(ctx, scanner, staff, staffId, input.pin);
  if (!(await confirmStaff(ctx, scanner, { id: staffId, authEpoch: staff.authEpoch ?? 0 })))
    throw new ConflictError('The sign-in changed. Try again.', 'SCAN_STAFF_CHANGED');
  return { kind: 'session', session: await staffSession(ctx, actor) };
}
