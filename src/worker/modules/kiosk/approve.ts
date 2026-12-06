import type { z } from 'zod';
import type {
  KioskApprovePinSchema,
  KioskApproveSchema,
  KioskViewSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../shared/kiosk-refusal.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { type ResolvedBadge, resolveBadgeRead } from '../scan/badge-resolve.ts';
import type { ScanActor } from '../scan/guard.ts';
import { reserveKioskApprovalBudget } from '../scan/kiosk-approval-budget.ts';
import {
  type ApprovalKind,
  approvalPinNeeded,
  issueApprovalGrant,
  takeApprovalGrant,
} from '../scan/kiosk-approval-grant.ts';
import {
  refundKioskBudget,
  requireKioskStaffOn,
  reserveKioskBadgeReadBudget,
  reserveKioskPinStepBudget,
} from '../scan/kiosk-badge-budget.ts';
import { verifyBadgePin } from '../scan/staff-badge-pin.ts';
import { auditApprovalRefused, limitBadgeReads } from '../scan/staff-badge-refusals.ts';
import { challengeInvalid, commitOfChallenge } from '../scan/staff-badge-sign-in.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { approverOf, type KioskBadgeRead, noteOf, scannerOf } from './approve-checks.ts';
import { guestOf, staffShortName } from './approve-view.ts';
import { greetName } from './lookup.ts';
import { scanIdOfKey } from './repo-approve.ts';
import { passRowsByIds } from './repo-lookup.ts';
import { type LastRefusal, lastRefusalOf } from './repo-staff-menu.ts';
import { admitPass, SOFT_REASONS } from './staff-menu.ts';

type View = z.infer<typeof KioskViewSchema>;
const SEE_DESK: View = { screen: 'see_desk' };
const note = (staffNote: NonNullable<View['staffNote']>): View => ({
  screen: 'see_desk',
  staffNote,
});

/** The refusal on screen, or null once a later scan, an admit or the 120 s window has ended it. */
const currentRefusal = (ctx: ServiceContext, actor: ScanActor, scannerId: string) =>
  lastRefusalOf(
    ctx.env.DB,
    actor.orgId,
    actor.mode,
    scannerId,
    ctx.clock.now() - LAST_REFUSAL_FRESH_MS,
  );

/** A grant for a refusal that is gone: logged once, answered as any other dead grant. */
function stale(ctx: ServiceContext, actor: ScanActor): AppError {
  ctx.log.info('kiosk.approval_stale', { orgId: actor.orgId, code: 'KIOSK_APPROVAL_STALE' });
  return challengeInvalid();
}

async function sheet(
  ctx: ServiceContext,
  actor: ScanActor,
  resolved: ResolvedBadge,
  refusal: LastRefusal,
  staffName: string,
  kind: ApprovalKind,
): Promise<View> {
  const { grant, expiresAt } = await issueApprovalGrant(ctx, actor, resolved, refusal, kind);
  const [pass] = await passRowsByIds(ctx.env.DB, actor.orgId, actor.mode, [refusal.passId]);
  return {
    screen: 'staff_approve',
    approval: {
      grant,
      expiresAt,
      staff: { name: staffShortName(staffName) },
      guest: await guestOf(ctx, actor, pass, refusal),
    },
  };
}

/**
 * Step 1, a badge read on see-desk. The read never writes a scan row, so the refusal stays the kiosk's
 * newest. A Low read gets a sheet with nothing on it but the PIN pad (`needsPin`).
 */
export async function issueApproval(
  ctx: ServiceContext,
  actor: ScanActor,
  read: KioskBadgeRead,
  approves: string,
): Promise<View> {
  const scanner = scannerOf(actor);
  const refusal = await currentRefusal(ctx, actor, scanner.id);
  const bound = refusal
    ? await scanIdOfKey(ctx.env.DB, actor.orgId, actor.mode, scanner.id, approves)
    : null;
  if (!refusal || bound !== refusal.id) {
    stale(ctx, actor);
    return note('not_accepted');
  }
  if (!SOFT_REASONS.has(refusal.reason)) {
    await auditApprovalRefused(ctx, actor, { code: 'BADGE_NOT_ACCEPTED', cause: 'hard_reason' });
    return note('not_accepted');
  }
  try {
    await requireKioskStaffOn(ctx, scanner);
    await limitBadgeReads(ctx, scanner.id);
    const refundRead = await reserveKioskBadgeReadBudget(ctx, scanner);
    const policy = await readBadgePolicy(ctx, actor.orgId);
    const resolved = await resolveBadgeRead(
      ctx,
      { orgId: actor.orgId, mode: actor.mode, actorKey: `scanner:${scanner.id}`, burnAs: actor },
      read,
      policy,
    );
    if (!resolved.ok) {
      await auditApprovalRefused(ctx, actor, resolved);
      return note('not_accepted');
    }
    const staff = await approverOf(ctx, actor, scanner, resolved.staffId);
    const needed = approvalPinNeeded(resolved, policy.policy, scanner);
    if (needed === null) {
      await auditApprovalRefused(ctx, actor, { code: 'LEVEL_TOO_LOW', cause: 'level_too_low' });
      return note('not_accepted');
    }
    // Checked now to refuse early; spent only when the admit succeeds.
    await (await reserveKioskApprovalBudget(ctx, scanner, staff.id))();
    const view =
      needed === 'personal'
        ? await pinSheet(ctx, actor, resolved, refusal)
        : await sheet(ctx, actor, resolved, refusal, staff.name, 'kiosk_admit');
    await refundKioskBudget(ctx, actor, scanner, refundRead);
    return view;
  } catch (error) {
    const shown = noteOf(error);
    if (!shown) throw error;
    if (error instanceof AppError)
      await auditApprovalRefused(ctx, actor, { code: error.code, cause: 'refused' });
    return note(shown);
  }
}

async function pinSheet(
  ctx: ServiceContext,
  actor: ScanActor,
  resolved: ResolvedBadge,
  refusal: LastRefusal,
): Promise<View> {
  const { grant, expiresAt } = await issueApprovalGrant(
    ctx,
    actor,
    resolved,
    refusal,
    'kiosk_admit',
  );
  return { screen: 'staff_approve', approval: { grant, expiresAt, needsPin: true } };
}

/** Step 1b: the personal PIN of a Low read. A right PIN trades the grant for a new one with the sheet filled in. */
export async function pinApproval(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof KioskApprovePinSchema>,
): Promise<View> {
  const scanner = scannerOf(actor);
  const refusal = await currentRefusal(ctx, actor, scanner.id);
  if (!refusal || !SOFT_REASONS.has(refusal.reason)) throw stale(ctx, actor);
  await requireKioskStaffOn(ctx, scanner);
  const refund = await reserveKioskPinStepBudget(ctx, scanner);
  const row = await takeApprovalGrant(ctx, actor, body.grant, refusal, 'pin');
  if (!row.staffId || !row.badgeId || !row.factor) throw challengeInvalid();
  await verifyBadgePin(
    ctx,
    { orgId: actor.orgId, scannerId: scanner.id, staffId: row.staffId },
    body.pin,
  );
  const commit = await commitOfChallenge(ctx, actor, row);
  if (!commit) throw challengeInvalid();
  const staff = await approverOf(ctx, actor, scanner, row.staffId);
  await refundKioskBudget(ctx, actor, scanner, refund);
  const resolved = {
    ok: true,
    badgeId: row.badgeId,
    staffId: row.staffId,
    passId: commit.passId,
    hasPersonalPin: true,
    factor: row.factor,
    commit,
  } as ResolvedBadge;
  return sheet(ctx, actor, resolved, refusal, staff.name, 'kiosk_admit_pinned');
}

/** Step 2: the tap. Everything is checked again; the one admit is the scan's own act with the approver as its person. */
export async function redeemApproval(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof KioskApproveSchema>,
): Promise<View> {
  const scanner = scannerOf(actor);
  const refusal = await currentRefusal(ctx, actor, scanner.id);
  if (!refusal || !SOFT_REASONS.has(refusal.reason)) throw stale(ctx, actor);
  await requireKioskStaffOn(ctx, scanner);
  const row = await takeApprovalGrant(ctx, actor, body.grant, refusal, 'redeem');
  if (!row.staffId) throw challengeInvalid();
  const commit = await commitOfChallenge(ctx, actor, row);
  if (!commit) throw challengeInvalid();
  const staff = await approverOf(ctx, actor, scanner, row.staffId);
  const refund = await reserveKioskApprovalBudget(ctx, scanner, staff.id);
  const approver: ScanActor = {
    ...actor,
    role: staff.role,
    staff: {
      id: staff.id,
      name: staff.name,
      role: staff.role,
      updatedAt: staff.updatedAt,
      pinResetRequired: false,
      level: null,
    },
  };
  const audit = {
    orgId: actor.orgId,
    actorType: 'scanner' as const,
    actorId: scanner.id,
    action: 'scan.kiosk.admit',
    targetType: 'scanner',
    targetId: scanner.id,
    detail: {
      scannerId: scanner.id,
      staffId: staff.id,
      via: 'badge_approval',
      passes: 1,
      admitted: 1,
    },
  };
  const done = await admitPass(ctx, approver, refusal.passId, refusal.id, (g, _scanId, won) => {
    grantedAudit(g, ctx, audit, won);
  }).catch(async (error: unknown) => {
    // The act's authority checks know a person on a kiosk only as its bound sign-in. Until they take a
    // one-act approver, the tap fails closed: nothing is admitted and nothing is spent.
    if (!(error instanceof AppError) || error.code !== 'SCAN_EPOCHS_MISSING') throw error;
    ctx.log.error('kiosk.approval_unsupported', {
      orgId: actor.orgId,
      code: 'KIOSK_APPROVAL_UNSUPPORTED',
    });
    return false;
  });
  if (!done) {
    await refund();
    await auditApprovalRefused(ctx, actor, { code: 'KIOSK_NO_REFUSAL', cause: 'admit_refused' });
    return SEE_DESK;
  }
  const [pass] = await passRowsByIds(ctx.env.DB, actor.orgId, actor.mode, [refusal.passId]);
  return { screen: 'welcome', ...(pass ? { greet: greetName(pass) } : {}) };
}
