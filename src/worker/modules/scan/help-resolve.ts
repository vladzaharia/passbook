import {
  SCAN_HELP_LIFETIME_MS,
  type ScanHelpRequest,
  type ScanHelpResolve,
} from '../../../shared/contracts/scan-help.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { ScanActor } from './guard.ts';
import {
  assertLive,
  assertNotSelf,
  assertRole,
  helpInReach,
  type Responder,
  responderOf,
} from './help-claim.ts';
import { helpError, ringHelp } from './help-raise-errors.ts';
import {
  approvalsSince,
  type HelpRow,
  helpById,
  helpOf,
  helpStaff,
  transitionHelp,
} from './repo-help.ts';
import { ROLE_RANK } from './rules.ts';

export const APPROVALS_PER_HOUR = 60;
const HOUR_MS = 3_600_000;
const stale = () => helpError('HELP_STALE', 'The request changed. Reload.');
const OUTCOME_STATE = { approved: 'approved', denied: 'denied', handled: 'handled' } as const;

/** Approvals and denials are audited; ids only, never a name or a pass value. Tried twice, then logged. */
async function audit(
  ctx: ServiceContext,
  actor: ScanActor,
  row: HelpRow,
  action: 'scan.help.approved' | 'scan.help.denied',
  denyReason: string | null,
): Promise<void> {
  const write = () =>
    auditStmt(ctx.env.DB, ctx, {
      orgId: row.org_id,
      actorType: actor.actor.type,
      actorId: actor.actor.id,
      action,
      targetType: 'scan_help_request',
      targetId: row.id,
      detail: {
        topic: row.topic,
        needs: row.needs,
        requesterScannerId: row.requester_scanner_id,
        actionId: row.action_id,
        ...(denyReason ? { denyReason } : {}),
      },
    }).run();
  await write()
    .catch(write)
    .catch(() => {
      ctx.log.error('scan.help.audit_failed', {
        orgId: row.org_id,
        code: 'SCAN_HELP_AUDIT_FAILED',
      });
    });
}

async function assertUnderCap(ctx: ServiceContext, actor: ScanActor, who: Responder) {
  const used = await approvalsSince(ctx.env.DB, {
    orgId: actor.orgId,
    mode: actor.mode,
    staffId: who.staffId,
    userId: who.userId,
    since: ctx.clock.now() - HOUR_MS,
  });
  if (used >= APPROVALS_PER_HOUR) {
    ctx.log.warn('scan.help.approver_limited', { orgId: actor.orgId, code: 'HELP_APPROVER_LIMIT' });
    throw helpError('HELP_APPROVER_LIMIT', 'Too many approvals this hour. Ask a manager.');
  }
}

/** Approve, deny or mark handled. Anything a second call repeats returns the row as it is. */
export async function resolveHelp(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
  body: ScanHelpResolve,
): Promise<ScanHelpRequest> {
  const who = responderOf(actor);
  const row = await helpInReach(ctx, actor, id);
  const state = OUTCOME_STATE[body.outcome];
  const by = who.userId ? 'admin' : 'responder';
  // The same decider repeating the same decision is a retry, not a change.
  if (
    row.state === state &&
    row.decided_by_staff_id === who.staffId &&
    row.decided_by_user_id === who.userId
  )
    return helpOf(row);
  assertLive(row);
  assertNotSelf(row, who);
  if (
    row.state === 'claimed' &&
    (row.claimed_by_scanner_id !== who.scannerId || row.claimed_by_staff_id !== who.staffId)
  )
    throw helpError('HELP_TAKEN', 'Someone else has this.');
  if (row.version !== body.version) throw stale();
  if (body.outcome === 'handled') {
    if (ROLE_RANK[who.role] < ROLE_RANK.desk)
      throw helpError('HELP_ROLE', 'A desk must answer this.');
  } else {
    if (row.kind !== 'approval') throw stale();
    assertRole(row, who);
  }
  const staff = who.staffId ? await helpStaff(ctx.env.DB, actor.orgId, who.staffId) : null;
  if (who.staffId && !staff) throw helpError('HELP_ROLE', 'This person can no longer answer.');
  if (body.outcome === 'approved') await assertUnderCap(ctx, actor, who);
  const now = ctx.clock.now();
  const done = await transitionHelp(
    ctx.env.DB,
    {
      orgId: row.org_id,
      mode: row.mode,
      id,
      from: ['open', 'claimed'],
      version: row.version,
      now,
    },
    {
      state,
      decided_by_staff_id: who.staffId,
      decided_by_scanner_id: who.scannerId,
      decided_by_user_id: who.userId,
      decided_auth_epoch: staff?.auth_epoch ?? null,
      decided_at: now,
      resolved_by: by,
      deny_reason: body.outcome === 'denied' ? (body.denyReason ?? 'other') : null,
      grant_expires_at: body.outcome === 'approved' ? now + SCAN_HELP_LIFETIME_MS.grant : null,
    },
  );
  if (!done) throw stale();
  const after = await helpById(ctx.env.DB, row.org_id, row.mode, id);
  if (!after) throw stale();
  ctx.log.info(`scan.help.${state}`, { orgId: row.org_id, code: row.topic });
  if (body.outcome !== 'handled')
    await audit(
      ctx,
      actor,
      after,
      body.outcome === 'approved' ? 'scan.help.approved' : 'scan.help.denied',
      after.deny_reason,
    );
  await ringHelp(ctx, actor, { scannerId: row.requester_scanner_id }, { id, state });
  await ringHelp(ctx, actor, {}, { id, expiresAt: after.expires_at, level: after.level });
  return helpOf(after);
}

/** The requester withdraws its own request. */
export async function cancelHelp(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<ScanHelpRequest> {
  const row = await helpInReach(ctx, actor, id);
  if (actor.principal !== 'scanner' || actor.scanner?.id !== row.requester_scanner_id)
    throw helpError('HELP_NOT_YOURS', 'This is not your request.');
  if (row.state === 'cancelled') return helpOf(row);
  assertLive(row);
  const done = await transitionHelp(
    ctx.env.DB,
    {
      orgId: row.org_id,
      mode: row.mode,
      id,
      from: ['open', 'claimed'],
      version: row.version,
      now: ctx.clock.now(),
    },
    { state: 'cancelled', decided_at: ctx.clock.now(), resolved_by: 'requester' },
  );
  if (!done) throw stale();
  const after = await helpById(ctx.env.DB, row.org_id, row.mode, id);
  if (!after) throw stale();
  ctx.log.info('scan.help.cancelled', { orgId: row.org_id, code: row.topic });
  await ringHelp(ctx, actor, {}, { id, expiresAt: after.expires_at, level: after.level });
  return helpOf(after);
}
