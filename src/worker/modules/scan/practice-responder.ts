import { SCAN_HELP_LIFETIME_MS } from '../../../shared/contracts/scan-help.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { ringHelp } from './help-raise-errors.ts';
import { findPracticeManager } from './practice-manager.ts';
import { type HelpRow, helpById } from './repo-help.ts';
import { decideHelp } from './repo-help-transition.ts';
import { kitByMirror } from './repo-practice.ts';
import { isPracticePass } from './repo-practice-sam.ts';

/** How long Ask a manager waits on the practice kit before Sam approves. */
export const PRACTICE_RESPONDER_DELAY_MS = 3000;

/**
 * Whether this request is one the practice responder may answer: an approval, still open, raised in a
 * Test session that is a practice mirror, for a current practice pass of that kit, and due. Anything
 * else (a Live session, a real pass, a help request) is never touched.
 */
async function answerable(ctx: ServiceContext, row: HelpRow): Promise<boolean> {
  if (row.mode !== 'test' || row.kind !== 'approval' || !row.pass_id) return false;
  if (row.state !== 'open' && row.state !== 'claimed') return false;
  if (row.raised_at + PRACTICE_RESPONDER_DELAY_MS > ctx.clock.now()) return false;
  if (row.expires_at <= ctx.clock.now()) return false;
  const kit = await kitByMirror(ctx.env.DB, row.org_id, row.session_id);
  return !!kit && (await isPracticePass(ctx.env.DB, row.org_id, kit.live_session_id, row.pass_id));
}

/**
 * Sam Practice approves a practice request three seconds after it was raised. The grant names the
 * requester's own paired device as the deciding device, so the redeem fence (a real manager row, a paired
 * device in the session) reads it like any approval, and it spends once on the requester's practice pass only.
 * Returns whether it approved now.
 */
export async function respondIfDue(ctx: ServiceContext, row: HelpRow): Promise<boolean> {
  if (!(await answerable(ctx, row))) return false;
  const sam = await findPracticeManager(ctx, row.org_id);
  const now = ctx.clock.now();
  const done = await decideHelp(
    ctx.env.DB,
    {
      orgId: row.org_id,
      mode: row.mode,
      id: row.id,
      from: ['open', 'claimed'],
      version: row.version,
      now,
    },
    {
      state: 'approved',
      decided_by_staff_id: sam.id,
      decided_by_scanner_id: row.requester_scanner_id,
      decided_by_user_id: null,
      decided_auth_epoch: sam.authEpoch,
      decided_at: now,
      resolved_by: 'responder',
      decided_level: 'top',
      grant_expires_at: now + SCAN_HELP_LIFETIME_MS.grant,
    },
    null,
    (applied) => [
      auditStmtWhere(
        ctx.env.DB,
        ctx,
        {
          orgId: row.org_id,
          actorType: 'system',
          actorId: 'practice-responder',
          action: 'scan.practice_approved',
          targetType: 'scan_help_request',
          targetId: row.id,
          detail: { requesterScannerId: row.requester_scanner_id, staffId: sam.id },
        },
        applied.sql,
        applied.params,
      ),
    ],
  );
  if (!done) return false;
  ctx.log.info('scan.practice_approved', { orgId: row.org_id });
  const after = await helpById(ctx.env.DB, row.org_id, row.mode, row.id);
  const actor = { orgId: row.org_id, mode: row.mode };
  await ringHelp(
    ctx,
    actor,
    { scannerId: row.requester_scanner_id },
    { id: row.id, state: 'approved' },
  );
  if (after)
    await ringHelp(
      ctx,
      actor,
      { sessionId: row.session_id },
      { id: row.id, expiresAt: after.expires_at, level: after.level },
    );
  return true;
}

/** The row as it stands after a due practice answer: the fresh one when Sam approved, else the row given. */
export async function answered(ctx: ServiceContext, row: HelpRow): Promise<HelpRow> {
  try {
    if (!(await respondIfDue(ctx, row))) return row;
  } catch (error) {
    // A missing practice manager is logged where it is found; the read still answers with the row as it is.
    if (error instanceof AppError && error.code === 'PRACTICE_MANAGER_UNAVAILABLE') return row;
    throw error;
  }
  return (await helpById(ctx.env.DB, row.org_id, row.mode, row.id)) ?? row;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** After a raise on the kit: wait out the delay, then answer. Never throws; a miss leaves the lazy read to answer. */
export async function respondAfterDelay(
  ctx: ServiceContext,
  requestId: string,
  orgId: string,
  mode: HelpRow['mode'],
) {
  try {
    await sleep(PRACTICE_RESPONDER_DELAY_MS);
    const row = await helpById(ctx.env.DB, orgId, mode, requestId);
    if (row) await respondIfDue(ctx, row);
  } catch (error) {
    ctx.log.warn('scan.practice_respond_failed', { orgId, code: 'PRACTICE_RESPOND_FAILED', error });
  }
}
