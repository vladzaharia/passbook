import type { z } from 'zod';
import {
  BADGE_LIMITS,
  type OverrideConfirmSchema,
  type OverrideGrantSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { grant } from '../../platform/authority.ts';
import { epochIs, rowIs } from '../../platform/authority-checks.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { scanActorChecks, scanPrincipal } from './authority-checks.ts';
import { badgeCommitGrant } from './badge-commit.ts';
import { checkLevel, pinNeeded } from './badge-level.ts';
import { resolveBadgeRead } from './badge-resolve.ts';
import { sessionMinimum } from './help-level.ts';
import { capsOf, checkCaps, DYNAMIC, overrideFactorRefusal } from './override-caps.ts';
import { challengeInvalid, ownOverride } from './override-own.ts';
import { verifyOverridePin } from './override-pin.ts';
import { mailOverrideReceipt } from './override-receipt.ts';
import { limitPerDevice, overrideNotAccepted } from './override-start.ts';
import { badgeReachable } from './repo-approvals.ts';
import { badgePassVisibleCheck } from './repo-badge-reads.ts';
import type { OverrideRow } from './repo-override.ts';
import {
  advanceOverride,
  confirmCheck,
  OVERRIDE_TABLES,
  type OverrideAdvance,
} from './repo-override-grant.ts';
import { profileOverrideById, profileOverrideManagerCheck } from './repo-profile-override.ts';
import { getStaff } from './repo-staff.ts';
import { ROLE_RANK } from './rules.ts';
import { badgeRefusal, refuseKiosk } from './staff-badge-refusals.ts';

export type OverrideConfirm = z.infer<typeof OverrideConfirmSchema>;
export type OverrideGrant = z.infer<typeof OverrideGrantSchema>;

export type OverrideConfirmResult =
  | { kind: 'granted'; grant: OverrideGrant }
  | { kind: 'pin'; body: { code: 'BADGE_PIN_REQUIRED'; challenge: string; expiresAt: number } };

/** Every refusal of the grant batch that names a person, a badge or a lapsed row reads the same way. */
const CODES = {
  config: 'OVERRIDE_LIMIT',
  limit: 'OVERRIDE_FACTOR',
  stale: 'BADGE_NOT_ACCEPTED',
  org: 'BADGE_NOT_ACCEPTED',
  lineage: 'BADGE_CHALLENGE_INVALID',
} as const;

/**
 * `POST /scan/approvals/override/{id}`, read arm: the Manager's badge on the requester's device. The grant
 * is bound to the summary the override was opened with; the requester's binding is not touched.
 */
async function confirmRead(
  ctx: ServiceContext,
  actor: ScanActor,
  row: OverrideRow,
  scannerId: string,
  read: Extract<OverrideConfirm, { read: unknown }>['read'],
): Promise<OverrideConfirmResult> {
  if (row.state !== 'open') throw challengeInvalid();
  await limitPerDevice(ctx, 'badge-read', scannerId, BADGE_LIMITS.readsPerDevice);
  const policyRead = await readBadgePolicy(ctx, actor.orgId);
  const { policy } = policyRead;
  const resolved = await resolveBadgeRead(
    ctx,
    {
      orgId: actor.orgId,
      mode: actor.mode,
      actorKey: `scanner:${scannerId}`,
      burnAs: actor,
      deviceRole: actor.scanner?.deviceRole ?? null,
    },
    read,
    policyRead,
  );
  if (!resolved.ok)
    throw resolved.code === 'BADGE_CODE_USED' ? badgeRefusal(resolved) : overrideNotAccepted();
  if (policy.overrideFactor === 'dynamic' && !DYNAMIC.includes(resolved.factor))
    throw overrideFactorRefusal();
  // A static factor needs a receipt and a "Not me" owner; a badge pass without an address or owner has neither.
  if (!DYNAMIC.includes(resolved.factor) && !(await badgeReachable(ctx.env.DB, resolved.badgeId))) {
    ctx.log.warn('scan.override', { orgId: actor.orgId, code: 'OVERRIDE_BADGE_UNREACHABLE' });
    throw overrideNotAccepted();
  }
  const approver = await getStaff(ctx.env.DB, actor.orgId, resolved.staffId);
  if (
    !approver ||
    approver.id === row.requesterStaffId ||
    ROLE_RANK[approver.role] < ROLE_RANK[row.needs]
  )
    throw overrideNotAccepted();
  await checkCaps(
    ctx,
    actor,
    approver.id,
    policy.overrideBudgetPerHour,
    scannerId,
    resolved.factor,
  );
  const profile = await profileOverrideById(ctx.env.DB, actor, row.id);
  if (
    profile &&
    (profile.state !== 'open' ||
      profile.sessionId !== actor.scanningSession?.id ||
      profile.expiresAt <= ctx.clock.now() ||
      !resolved.hasPersonalPin)
  )
    throw overrideNotAccepted();
  const session = sessionMinimum(actor);
  const ordinaryNeeded = pinNeeded(
    resolved.factor,
    'approve',
    policy,
    resolved.hasPersonalPin,
    session,
  );
  if (ordinaryNeeded === null) throw overrideNotAccepted();
  const needed = profile ? 'personal' : ordinaryNeeded;
  const level =
    needed === 'none'
      ? checkLevel({ factor: resolved.factor, pin: 'none' }, 'approve', policy, session)
      : null;
  if (level && !level.ok) throw overrideNotAccepted();
  const now = ctx.clock.now();
  const toPin = needed === 'personal';
  const advance: OverrideAdvance = {
    id: row.id,
    from: 'open',
    to: toPin ? 'pin' : 'granted',
    approverStaffId: approver.id,
    approverBadgeId: resolved.badgeId,
    approverAuthEpoch: approver.authEpoch ?? 0,
    approverPassId: resolved.commit.passId,
    approverCredentialGen: resolved.commit.credentialGeneration,
    approverLifecycleGen: resolved.commit.lifecycleGeneration,
    factor: resolved.factor,
    pinExpiresAt: toPin ? now + BADGE_LIMITS.challengeMs : null,
    pinKind: toPin ? null : 'none',
    decidedLevel: level?.ok ? level.level : null,
    configRevision: toPin ? null : policyRead.configRevision,
    now,
    grantMs: BADGE_LIMITS.grantMs,
  };
  const done = badgeCommitGrant(
    resolved.commit,
    (checks) =>
      grant(ctx, {
        purpose: 'org_mode.scan.override.confirm',
        principal: scanPrincipal(actor),
        checks: [
          ...checks,
          ...scanActorChecks(actor, { now }),
          confirmCheck({
            id: row.id,
            orgId: actor.orgId,
            mode: actor.mode,
            scannerId,
            expect: 'open',
            now,
          }),
          ...(toPin
            ? []
            : capsOf(actor.orgId, approver.id, scannerId, resolved.factor, policy, now)),
        ],
        target: row.id,
        codes: CODES,
        tables: [...OVERRIDE_TABLES],
      }),
    now,
  );
  advanceOverride(done.g, advance);
  await runStep(done.g);
  if (!toPin) ctx.waitUntil(mailOverrideReceipt(ctx, row.id));
  return toPin
    ? {
        kind: 'pin',
        body: {
          code: 'BADGE_PIN_REQUIRED',
          challenge: row.id,
          expiresAt: advance.pinExpiresAt ?? 0,
        },
      }
    : { kind: 'granted', grant: { overrideId: row.id, expiresAt: now + BADGE_LIMITS.grantMs } };
}

/** Runs the grant; the override must have moved, or the step lost a race. */
async function runStep(g: ReturnType<typeof grant>): Promise<void> {
  const results = await g.commit();
  if (results.at(-1)?.results.length !== 1) throw challengeInvalid();
}

/** PIN arm: the Manager's personal PIN against the challenge that is bound to this override. */
async function confirmPin(
  ctx: ServiceContext,
  actor: ScanActor,
  row: OverrideRow,
  scannerId: string,
  pin: string,
): Promise<OverrideConfirmResult> {
  const now = ctx.clock.now();
  if (
    row.state !== 'pin' ||
    !row.approverStaffId ||
    !row.approverBadgeId ||
    row.approverAuthEpoch === null ||
    !row.approverPassId ||
    row.approverCredentialGen === null ||
    row.approverLifecycleGen === null ||
    !row.factor ||
    (row.pinExpiresAt ?? 0) <= now
  )
    throw challengeInvalid();
  await verifyOverridePin(
    ctx,
    { orgId: actor.orgId, scannerId, staffId: row.approverStaffId },
    pin,
  );
  const profile = await profileOverrideById(ctx.env.DB, actor, row.id);
  if (
    profile &&
    (profile.state !== 'open' ||
      profile.sessionId !== actor.scanningSession?.id ||
      profile.expiresAt <= ctx.clock.now())
  )
    throw challengeInvalid();
  const policyRead = await readBadgePolicy(ctx, actor.orgId);
  if (policyRead.policy.overrideFactor === 'dynamic' && !DYNAMIC.includes(row.factor))
    throw overrideFactorRefusal();
  const level = checkLevel(
    { factor: row.factor, pin: 'personal' },
    'approve',
    policyRead.policy,
    sessionMinimum(actor),
  );
  if (!level.ok) throw overrideNotAccepted();
  await checkCaps(
    ctx,
    actor,
    row.approverStaffId,
    policyRead.policy.overrideBudgetPerHour,
    scannerId,
    row.factor,
  );
  const at = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org_mode.scan.override.confirm',
    principal: scanPrincipal(actor),
    checks: [
      ...scanActorChecks(actor, { now: at }),
      ...(profile ? [profileOverrideManagerCheck(row.id, row.approverStaffId, at)] : []),
      confirmCheck({
        id: row.id,
        orgId: actor.orgId,
        mode: actor.mode,
        scannerId,
        expect: 'pin',
        now: at,
      }),
      rowIs(
        'scan_staff',
        row.approverStaffId,
        { auth_epoch: row.approverAuthEpoch, disabled_at: null },
        'stale',
      ),
      rowIs('scan_staff_badges', row.approverBadgeId, { ended_at: null }, 'stale'),
      badgePassVisibleCheck(
        row.approverPassId,
        row.approverCredentialGen,
        row.approverLifecycleGen,
      ),
      rowIs('orgs', actor.orgId, { status: 'active' }, 'org'),
      epochIs('orgs', actor.orgId, 'config_revision', policyRead.configRevision, 'org'),
      ...capsOf(actor.orgId, row.approverStaffId, scannerId, row.factor, policyRead.policy, at),
    ],
    target: row.id,
    codes: CODES,
    tables: [...OVERRIDE_TABLES],
  });
  const grantMs = profile
    ? Math.min(BADGE_LIMITS.grantMs, row.expiresAt - at)
    : BADGE_LIMITS.grantMs;
  advanceOverride(g, {
    id: row.id,
    from: 'pin',
    to: 'granted',
    approverStaffId: row.approverStaffId,
    approverBadgeId: row.approverBadgeId,
    approverAuthEpoch: row.approverAuthEpoch,
    approverPassId: row.approverPassId,
    approverCredentialGen: row.approverCredentialGen,
    approverLifecycleGen: row.approverLifecycleGen,
    factor: row.factor,
    pinExpiresAt: row.pinExpiresAt,
    pinKind: 'personal',
    decidedLevel: level.level,
    configRevision: policyRead.configRevision,
    now: at,
    grantMs,
  });
  await runStep(g);
  ctx.waitUntil(mailOverrideReceipt(ctx, row.id));
  return { kind: 'granted', grant: { overrideId: row.id, expiresAt: at + grantMs } };
}

/** `POST /scan/approvals/override/{id}`: the Manager's read, then (after a challenge) the PIN. */
export async function confirmOverride(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
  body: OverrideConfirm,
): Promise<OverrideConfirmResult> {
  refuseKiosk(actor.scanner);
  const { row, scannerId } = await ownOverride(ctx, actor, id);
  try {
    if ('read' in body) return await confirmRead(ctx, actor, row, scannerId, body.read);
    if (body.challenge !== row.id) throw challengeInvalid();
    return await confirmPin(ctx, actor, row, scannerId, body.pin);
  } catch (error) {
    if (error instanceof AppError && error.code === 'BADGE_NOT_ACCEPTED')
      throw overrideNotAccepted();
    throw error;
  }
}
