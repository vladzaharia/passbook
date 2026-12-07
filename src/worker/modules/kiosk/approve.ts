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
import { oneActApprover } from '../scan/kiosk-approval-actor.ts';
import {
  checkKioskApprovalBudget,
  reserveKioskApprovalBudget,
} from '../scan/kiosk-approval-budget.ts';
import {
  type ApprovalKind,
  approvalPinNeeded,
  issueApprovalGrant,
  kioskApprovalRequestHash,
  peekApprovalGrant,
  spendApprovalGrant,
  takeApprovalPin,
} from '../scan/kiosk-approval-grant.ts';
import {
  refundKioskBudget,
  requireKioskStaffOn,
  reserveKioskBadgeReadBudget,
  reserveKioskPinStepBudget,
} from '../scan/kiosk-badge-budget.ts';
import { approvalGrantLive } from '../scan/repo-badge-approval.ts';
import { auditApprovalRefused, limitBadgeReads } from '../scan/staff-badge-refusals.ts';
import { challengeInvalid, commitOfChallenge } from '../scan/staff-badge-sign-in.ts';
import { requireSignIn } from '../scan/staff-session.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { approverOf, type KioskBadgeRead, noteOf, scannerOf } from './approve-checks.ts';
import { guestOf, staffShortName } from './approve-view.ts';
import { greetName } from './lookup.ts';
import { kioskSettingsOf } from './lookup-gate.ts';
import { noNewerKioskScan, scanIdOfKey, writePinRehash } from './repo-approve.ts';
import { passRowsByIds } from './repo-lookup.ts';
import { type LastRefusal, lastRefusalOf } from './repo-staff-menu.ts';
import { admitPass, notOverridable } from './staff-menu.ts';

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

/** A refusal that is gone: logged once. */
const logStale = (ctx: ServiceContext, actor: ScanActor): void =>
  ctx.log.info('kiosk.approval_stale', { orgId: actor.orgId, code: 'KIOSK_APPROVAL_STALE' });

/** A grant for a refusal that is gone is answered as any other dead grant. */
function stale(ctx: ServiceContext, actor: ScanActor): AppError {
  logStale(ctx, actor);
  return challengeInvalid();
}

/** A refusal of the PIN or tap step is audited like one of the read; it still reaches the caller as it was. */
async function audited<T>(
  ctx: ServiceContext,
  actor: ScanActor,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError && !UNAUDITED.has(error.code))
      await auditApprovalRefused(ctx, actor, { code: error.code, cause: 'refused' });
    throw error;
  }
}

/** Limit and cap refusals are counted, not written down: junk requests add no rows. */
const UNAUDITED = new Set(['KIOSK_APPROVAL_CAPPED', 'RATE_LIMITED']);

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
    logStale(ctx, actor);
    return note('not_accepted');
  }
  if (!refusal.overridable) {
    await auditApprovalRefused(ctx, actor, { code: 'BADGE_NOT_ACCEPTED', cause: 'hard_reason' });
    return note('not_accepted');
  }
  try {
    requireSignIn(actor);
    await requireKioskStaffOn(ctx, scanner);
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
    // Read only: the caps are spent when the admit succeeds.
    await checkKioskApprovalBudget(ctx, scanner, staff.id);
    const view =
      needed === 'personal'
        ? await pinSheet(ctx, actor, resolved, refusal)
        : await sheet(ctx, actor, resolved, refusal, staff.name, 'kiosk_admit');
    await refundKioskBudget(ctx, actor, scanner, refundRead);
    return view;
  } catch (error) {
    const shown = noteOf(error);
    if (!shown) throw error;
    if (error instanceof AppError && !UNAUDITED.has(error.code))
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
export const pinApproval = (
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof KioskApprovePinSchema>,
): Promise<View> => audited(ctx, actor, () => pinStep(ctx, actor, body));

async function pinStep(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof KioskApprovePinSchema>,
): Promise<View> {
  const scanner = scannerOf(actor);
  await limitBadgeReads(ctx, scanner.id);
  requireSignIn(actor);
  const refusal = await currentRefusal(ctx, actor, scanner.id);
  if (!refusal) throw stale(ctx, actor);
  if (!refusal.overridable) throw notOverridable();
  await requireKioskStaffOn(ctx, scanner);
  const refund = await reserveKioskPinStepBudget(ctx, scanner);
  const { row, rehash } = await takeApprovalPin(ctx, actor, body.grant, refusal, body.pin);
  if (!row.staffId || !row.badgeId || !row.factor) throw challengeInvalid();
  const commit = await commitOfChallenge(ctx, actor, row);
  if (!commit) throw challengeInvalid();
  const staff = await approverOf(ctx, actor, scanner, row.staffId);
  await refundKioskBudget(ctx, actor, scanner, refund);
  if (rehash) await writePinRehash(ctx, scanner, row.staffId, rehash);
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
export const redeemApproval = (
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof KioskApproveSchema>,
): Promise<View> => audited(ctx, actor, () => redeemStep(ctx, actor, body));

async function redeemStep(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof KioskApproveSchema>,
): Promise<View> {
  const scanner = scannerOf(actor);
  await limitBadgeReads(ctx, scanner.id);
  // A bearer terminal skips the staff checks, so only a cookie session takes an approver; no grant is spent before this.
  if (actor.terminal) throw challengeInvalid();
  requireSignIn(actor);
  const refusal = await currentRefusal(ctx, actor, scanner.id);
  if (!refusal) throw stale(ctx, actor);
  // Before any grant is peeked or spent: an entry-rule refusal is never let in, whoever approves.
  if (!refusal.overridable) throw notOverridable();
  await requireKioskStaffOn(ctx, scanner);
  const row = await peekApprovalGrant(ctx, actor, body.grant, refusal);
  if (!row.staffId) throw challengeInvalid();
  const staff = await approverOf(ctx, actor, scanner, row.staffId);
  const approver = await oneActApprover(
    ctx,
    actor,
    row,
    kioskSettingsOf(actor)?.kioskOverrideRole ?? 'manager',
  );
  if (!approver) throw challengeInvalid();
  const refund = await reserveKioskApprovalBudget(ctx, scanner, staff.id);
  const pinned =
    row.requestHash === (await kioskApprovalRequestHash('kiosk_admit_pinned', refusal, scanner.id));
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
      factor: row.factor,
      level: pinned ? 'personal_pin' : 'badge',
      refusalScanId: refusal.id,
    },
  };
  let admit: Awaited<ReturnType<typeof admitPass>> = { ok: false, reason: null };
  try {
    admit = await admitPass(
      ctx,
      approver,
      refusal.passId,
      refusal.id,
      (g, scanId, won) => {
        // The grant is spent in this batch, only if this scan holds the gate: a loss leaves it usable.
        won.push(spendApprovalGrant(g, row, refusal, ctx.clock.now(), scanId));
        grantedAudit(g, ctx, audit, won);
      },
      ['scan_badge_challenges'],
      // The gate waits for the grant to be live and the refusal to be the kiosk's newest scan (at, id).
      [approvalGrantLive(row, refusal, ctx.clock.now()), noNewerKioskScan(scanner.id, refusal)],
    );
  } finally {
    if (!admit.ok) await refundKioskBudget(ctx, actor, scanner, refund);
  }
  if (!admit.ok) {
    await auditApprovalRefused(ctx, actor, {
      code: admit.reason ?? 'KIOSK_OVERRIDE_ENTRY_RULE',
      cause: 'admit_refused',
    });
    return SEE_DESK;
  }
  const [pass] = await passRowsByIds(ctx.env.DB, actor.orgId, actor.mode, [refusal.passId]);
  return { screen: 'welcome', ...(pass ? { greet: greetName(pass) } : {}) };
}
