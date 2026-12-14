import {
  SCAN_HELP_LIFETIME_MS,
  type ScanHelpRequest,
} from '../../../shared/contracts/scan-help.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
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
import { helpError, ringHelp } from './help-raise-errors.ts';
import { helpById, helpOf, helpStaff, remoteApprovalsOn } from './repo-help.ts';
import { transitionHelp } from './repo-help-transition.ts';
import { scanEpochsOf } from './scan-epochs.ts';

/** First name and last initial: what the requester's screen shows. */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  const last = parts.length > 1 ? ` ${(parts[parts.length - 1] ?? '').charAt(0)}.` : '';
  return `${parts[0] ?? name}${last}`;
}

/**
 * The epoch the guard proved is the one recorded: a re-read could launder a bump since then.
 * Throws when the responder can no longer answer; the staff row is null for an admin.
 */
export async function answerStaff(ctx: ServiceContext, actor: ScanActor, who: Responder) {
  const captured = who.staffId ? scanEpochsOf(actor)?.staff : undefined;
  const staff = who.staffId
    ? await helpStaff(ctx.env.DB, actor.orgId, who.staffId, actor.mode)
    : null;
  if (who.staffId && (!staff || captured?.id !== who.staffId || staff.auth_epoch !== captured.auth))
    throw helpError('HELP_ROLE', 'This person can no longer answer.');
  return { captured, staff };
}

/**
 * "I am coming": the answerer keeps the claim and the requester reads who is on the way. The request
 * lives on to now + 5 minutes, once; saying it again changes nothing.
 */
export async function comeHere(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
  version: number,
): Promise<ScanHelpRequest> {
  const who = responderOf(actor);
  const row = await helpInReach(ctx, actor, id);
  await requireApprovalsReach(ctx, actor);
  const mine =
    row.claimed_by_scanner_id === who.scannerId && row.claimed_by_staff_id === who.staffId;
  if (row.state === 'claimed' && mine && row.coming_name !== null) return helpOf(row);
  assertLive(row);
  assertNotSelf(row, who);
  if (row.state === 'claimed' && !mine) throw helpError('HELP_TAKEN', 'Someone else has this.');
  if (row.version !== version) throw helpError('HELP_STALE', 'The request changed. Reload.');
  if (row.kind !== 'approval') throw helpError('HELP_STALE', 'The request changed. Reload.');
  assertRole(row, who);
  const { staff } = await answerStaff(ctx, actor, who);
  if (!(await remoteApprovalsOn(ctx.env.DB, row.org_id, row.mode, row.session_id)))
    throw helpError('HELP_FORBIDDEN', 'This session does not allow remote approval.');
  const now = ctx.clock.now();
  const extend = row.extended_at === null;
  const done = await transitionHelp(
    ctx.env.DB,
    { orgId: row.org_id, mode: row.mode, id, from: ['open', 'claimed'], version: row.version, now },
    {
      state: 'claimed',
      claimed_by_staff_id: who.staffId,
      claimed_by_scanner_id: who.scannerId,
      claimed_at: row.claimed_at ?? now,
      coming_staff_id: who.staffId,
      coming_name: staff ? shortName(staff.name) : 'An admin',
      ...(extend ? { extended_at: now, expires_at: now + SCAN_HELP_LIFETIME_MS.help } : {}),
    },
  );
  if (!done) throw helpError('HELP_STALE', 'The request changed. Reload.');
  const after = await helpById(ctx.env.DB, row.org_id, row.mode, id);
  if (!after) throw helpError('HELP_STALE', 'The request changed. Reload.');
  ctx.log.info('scan.help.coming', { orgId: row.org_id, code: row.topic });
  await ringHelp(ctx, actor, { scannerId: row.requester_scanner_id }, { id, state: 'coming' });
  await ringHelp(
    ctx,
    actor,
    { sessionId: row.session_id },
    { id, expiresAt: after.expires_at, level: after.level },
  );
  return helpOf(after);
}
