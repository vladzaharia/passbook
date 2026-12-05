import {
  SCAN_HELP_LIFETIME_MS,
  type ScanHelpRequest,
  type ScanHelpResolve,
} from '../../../shared/contracts/scan-help.ts';
import type { SqlValue } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { type PinDecision, requireDecisionPin } from './approval-pin.ts';
import { refuseCapped } from './approver-cap.ts';
import type { ScanActor } from './guard.ts';
import {
  assertLive,
  assertNotSelf,
  assertRole,
  helpInReach,
  type Responder,
  responderOf,
} from './help-claim.ts';
import { requireApprovalsReach } from './help-gate.ts';
import { levelRefusal, requireNetworkedLevel } from './help-level.ts';
import { helpError, ringHelp } from './help-raise-errors.ts';
import { APPROVAL_HOUR_MS, APPROVALS_PER_HOUR } from './repo-approvers.ts';
import { type HelpRow, helpById, helpOf, helpStaff, remoteApprovalsOn } from './repo-help.ts';
import {
  approvalsSince,
  decideHelp,
  type HelpAt,
  transitionHelp,
  withdrawGrant,
} from './repo-help-transition.ts';
import { ROLE_RANK } from './rules.ts';
import { scanEpochsOf } from './scan-epochs.ts';

export { APPROVALS_PER_HOUR };

const HOUR_MS = APPROVAL_HOUR_MS;
const stale = () => helpError('HELP_STALE', 'The request changed. Reload.');
const OUTCOME_STATE = { approved: 'approved', denied: 'denied', handled: 'handled' } as const;

/** Approvals and denials are audited in the decision's own batch; ids only, never a name or a pass value. */
function auditFor(
  ctx: ServiceContext,
  actor: ScanActor,
  row: HelpRow,
  outcome: 'approved' | 'denied',
  who: Responder,
  epoch: number | null,
  denyReason: string | null,
  decision: PinDecision | null,
) {
  return (applied: { sql: string; params: SqlValue[] }) => [
    auditStmtWhere(
      ctx.env.DB,
      ctx,
      {
        orgId: row.org_id,
        actorType: actor.actor.type,
        actorId: actor.actor.id,
        action: outcome === 'approved' ? 'scan.help.approved' : 'scan.help.denied',
        targetType: 'scan_help_request',
        targetId: row.id,
        detail: {
          topic: row.topic,
          needs: row.needs,
          requesterScannerId: row.requester_scanner_id,
          actionId: row.action_id,
          staffId: who.staffId,
          userId: who.userId,
          authEpoch: epoch,
          via: 'remote',
          ...(decision ?? {}),
          ...(denyReason ? { denyReason } : {}),
        },
      },
      applied.sql,
      applied.params,
    ),
    // The decision as one row of its own, the same shape an on-device decision writes.
    auditStmtWhere(
      ctx.env.DB,
      ctx,
      {
        orgId: row.org_id,
        actorType: actor.actor.type,
        actorId: actor.actor.id,
        action: 'scan.approval.decided',
        targetType: 'scan_help_request',
        targetId: row.id,
        detail: {
          pinMode: decision?.pinMode ?? null,
          pinEntered: decision?.pinEntered ?? false,
          via: 'remote',
          outcome,
          requesterScannerId: row.requester_scanner_id,
          approverScannerId: who.scannerId,
          tappedByStaffId: who.staffId,
          approveAsStaffId: null,
        },
      },
      applied.sql,
      applied.params,
    ),
  ];
}

async function assertUnderCap(ctx: ServiceContext, actor: ScanActor, who: Responder) {
  const used = await approvalsSince(ctx.env.DB, {
    orgId: actor.orgId,
    mode: actor.mode,
    staffId: who.staffId,
    userId: who.userId,
    since: ctx.clock.now() - HOUR_MS,
  });
  if (used >= APPROVALS_PER_HOUR) await refuseCapped(ctx, actor, { approverId: who.staffId, used });
}

/** Approve, deny or mark handled. Anything a second call repeats returns the row as it is. */
export async function resolveHelp(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
  body: ScanHelpResolve,
): Promise<ScanHelpRequest> {
  if (body.outcome === 'come_here') throw helpError('HELP_STALE', 'Not supported yet.');
  const who = responderOf(actor);
  const decision =
    body.outcome === 'handled'
      ? null
      : await requireDecisionPin(
          ctx,
          actor,
          body.outcome === 'approved' ? 'approve' : 'deny',
          body.pin,
        );
  const row = await helpInReach(ctx, actor, id);
  await requireApprovalsReach(ctx, actor);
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
  // The epoch the guard proved is the one recorded: a re-read could launder a bump since then.
  const captured = who.staffId ? scanEpochsOf(actor)?.staff : undefined;
  const staff = who.staffId ? await helpStaff(ctx.env.DB, actor.orgId, who.staffId) : null;
  if (who.staffId && (!staff || captured?.id !== who.staffId || staff.auth_epoch !== captured.auth))
    throw helpError('HELP_ROLE', 'This person can no longer answer.');
  if (
    row.kind === 'approval' &&
    !(await remoteApprovalsOn(ctx.env.DB, row.org_id, row.mode, row.session_id))
  )
    throw helpError('HELP_FORBIDDEN', 'This session does not allow remote approval.');
  const approving = body.outcome === 'approved';
  if (approving) await assertUnderCap(ctx, actor, who);
  if (approving && !(await requireNetworkedLevel(ctx, actor, who))) {
    // The request stays open; the requester's device is told an in-person override is the way.
    await ringHelp(ctx, actor, { scannerId: row.requester_scanner_id }, { id, state: 'in_person' });
    throw levelRefusal();
  }
  const now = ctx.clock.now();
  const epoch = captured?.auth ?? null;
  const denyReason = body.outcome === 'denied' ? (body.denyReason ?? 'other') : null;
  const done = await decideHelp(
    ctx.env.DB,
    {
      orgId: row.org_id,
      mode: row.mode,
      id,
      from: ['open', 'claimed'],
      version: row.version,
      now,
      ...(who.staffId && who.scannerId && captured
        ? { binding: { scannerId: who.scannerId, staffId: who.staffId, epoch: captured.auth, now } }
        : {}),
    },
    {
      state,
      decided_by_staff_id: who.staffId,
      decided_by_scanner_id: who.scannerId,
      decided_by_user_id: who.userId,
      decided_auth_epoch: epoch,
      decided_at: now,
      resolved_by: by,
      deny_reason: denyReason,
      grant_expires_at: approving ? now + SCAN_HELP_LIFETIME_MS.grant : null,
      decided_pin_mode: decision?.pinMode ?? null,
      decided_with_pin: decision ? Number(decision.pinEntered) : null,
    },
    approving
      ? {
          staffId: who.staffId,
          userId: who.userId,
          since: now - HOUR_MS,
          limit: APPROVALS_PER_HOUR,
        }
      : null,
    body.outcome === 'handled'
      ? null
      : auditFor(ctx, actor, row, body.outcome, who, epoch, denyReason, decision),
  );
  if (!done) {
    if (approving) await assertUnderCap(ctx, actor, who);
    // A request that still stands means the approver's own sign-in ended, not that it moved.
    const standing = who.staffId ? await helpById(ctx.env.DB, row.org_id, row.mode, id) : null;
    if (
      standing &&
      standing.version === row.version &&
      ['open', 'claimed'].includes(standing.state)
    )
      throw new ConflictError(
        'The scanner or staff member changed. Try again.',
        'SCAN_STAFF_CHANGED',
      );
    throw stale();
  }
  const after = await helpById(ctx.env.DB, row.org_id, row.mode, id);
  if (!after) throw stale();
  ctx.log.info(`scan.help.${state}`, { orgId: row.org_id, code: row.topic });
  await ringHelp(ctx, actor, { scannerId: row.requester_scanner_id }, { id, state });
  await ringHelp(
    ctx,
    actor,
    { sessionId: row.session_id },
    { id, expiresAt: after.expires_at, level: after.level },
  );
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
  if (row.state !== 'approved' || row.topic !== 'kiosk_admit') assertLive(row);
  const at: HelpAt = {
    orgId: row.org_id,
    mode: row.mode,
    id,
    // An approved `kiosk_admit` grant is withdrawn too (K-D18).
    from: row.topic === 'kiosk_admit' ? ['open', 'claimed', 'approved'] : ['open', 'claimed'],
    version: row.version,
    // A grant outlives the request's expiry; the version check keeps the withdrawal safe.
    now: row.state === 'approved' ? null : ctx.clock.now(),
  };
  // Withdrawing an approved grant keeps who approved it and when; its audit row commits with it.
  const done =
    row.state === 'approved'
      ? await withdrawGrant(ctx.env.DB, at, ctx.clock.now(), (applied) =>
          auditStmtWhere(
            ctx.env.DB,
            ctx,
            {
              orgId: row.org_id,
              actorType: actor.actor.type,
              actorId: actor.actor.id,
              action: 'scan.help.withdrawn',
              targetType: 'scan_help_request',
              targetId: id,
              detail: { topic: row.topic, requesterScannerId: row.requester_scanner_id },
            },
            applied.sql,
            applied.params,
          ),
        )
      : await transitionHelp(ctx.env.DB, at, {
          state: 'cancelled',
          decided_at: ctx.clock.now(),
          resolved_by: 'requester',
        });
  if (!done) throw stale();
  const after = await helpById(ctx.env.DB, row.org_id, row.mode, id);
  if (!after) throw stale();
  ctx.log.info('scan.help.cancelled', { orgId: row.org_id, code: row.topic });
  await ringHelp(
    ctx,
    actor,
    { sessionId: row.session_id },
    { id, expiresAt: after.expires_at, level: after.level },
  );
  return helpOf(after);
}
