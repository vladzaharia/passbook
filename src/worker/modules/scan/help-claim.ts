import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scopeSessionId } from './actor.ts';
import type { ScanActor } from './guard.ts';
import { expireIfLapsed } from './help-expire.ts';
import { requireApprovalsReach } from './help-gate.ts';
import { helpError, ringHelp } from './help-raise-errors.ts';
import { type HelpRow, helpById, helpOf } from './repo-help.ts';
import { helpByIdRead } from './repo-help-read.ts';
import { transitionHelp } from './repo-help-transition.ts';
import { scanReadAuthority } from './repo-read-authority.ts';
import { ROLE_RANK } from './rules.ts';

/** Who is answering: a bound person on a Staff device, or an admin. */
export interface Responder {
  staffId: string | null;
  userId: string | null;
  scannerId: string | null;
  role: ScanRole;
  /** The responder's binding level now (badge sign-in, or a live step-up); null for a PIN sign-in or an admin. */
  level: AssuranceLevel | null;
}

/**
 * Only a signed-in person, or an admin joined to the device, on a Staff device (a Handheld or Console)
 * answers. An admin web session, an API key, and a kiosk, Customer screen or Monitor token never do (§10.2).
 */
export function responderOf(actor: ScanActor): Responder {
  const device = actor.scanner;
  if (actor.apiKeyId || !device || !isStaffDeviceRole(device.deviceRole))
    throw helpError('HELP_RESPONDER_DEVICE', 'Only a staff device can answer.');
  if (actor.principal === 'admin') {
    // An admin who joined this device (never a web session: it has no device) answers as themselves.
    if (actor.actor.type !== 'user' || !actor.role || !actor.tenantAuthority)
      throw helpError('HELP_RESPONDER_DEVICE', 'Only a staff device can answer.');
    return {
      staffId: null,
      userId: actor.actor.id,
      scannerId: device.id,
      role: actor.role,
      level: null,
    };
  }
  if (actor.principal !== 'scanner')
    throw helpError('HELP_RESPONDER_DEVICE', 'Only a staff device can answer.');
  if (!actor.staff || !actor.role) throw helpError('STAFF_NOT_BOUND', 'Sign in to answer.');
  return {
    staffId: actor.staff.id,
    userId: null,
    scannerId: device.id,
    role: actor.role,
    level: actor.staff.level,
  };
}

/** A request of this actor's session, in its org and mode; anything else is not found. */
export async function helpInReach(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<HelpRow> {
  const row = await helpByIdRead(
    ctx.env.DB,
    scanReadAuthority(actor, { now: ctx.clock.now() }),
    actor.orgId,
    actor.mode,
    id,
  );
  const session = scopeSessionId(actor);
  if (!row || !session || row.session_id !== session) throw new NotFoundError('Request not found.');
  return expireIfLapsed(ctx, row);
}

/** Not the requester's device and not the requester's person. */
export function assertNotSelf(row: HelpRow, who: Responder): void {
  if (
    (who.scannerId !== null && who.scannerId === row.requester_scanner_id) ||
    (who.staffId !== null && who.staffId === row.requester_staff_id)
  )
    throw helpError('HELP_SELF', 'You cannot answer your own request.');
}

/** The role the request needs. */
export function assertRole(row: HelpRow, who: Responder): void {
  const floor = row.needs === 'manager' ? 'manager' : 'desk';
  if (ROLE_RANK[who.role] < ROLE_RANK[floor])
    throw helpError('HELP_ROLE', `A ${floor} must answer this.`);
}

const lapsed = () => helpError('HELP_EXPIRED', 'The request ran out. Ask again.');

/** A live request, or the refusal that says why not. */
export function assertLive(row: HelpRow): void {
  if (row.state === 'expired') throw lapsed();
  if (row.state !== 'open' && row.state !== 'claimed')
    throw helpError('HELP_STALE', 'The request changed. Reload.');
}

const sameClaimer = (row: HelpRow, who: Responder) =>
  row.claimed_by_scanner_id === who.scannerId && row.claimed_by_staff_id === who.staffId;

async function ringAll(ctx: ServiceContext, actor: ScanActor, row: HelpRow, state: string) {
  await ringHelp(ctx, actor, { scannerId: row.requester_scanner_id }, { id: row.id, state });
  await ringHelp(
    ctx,
    actor,
    { sessionId: row.session_id },
    { id: row.id, expiresAt: row.expires_at, level: row.level },
  );
}

/** Take an open request; the version must match, so two takers cannot both win. */
export async function claimHelp(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
  version: number,
): Promise<ScanHelpRequest> {
  const who = responderOf(actor);
  const row = await helpInReach(ctx, actor, id);
  await requireApprovalsReach(ctx, actor);
  assertNotSelf(row, who);
  assertRole(row, who);
  if (row.state === 'claimed' && sameClaimer(row, who) && row.version === version)
    return helpOf(row);
  assertLive(row);
  if (row.state !== 'open' || row.version !== version)
    throw helpError('HELP_TAKEN', 'Someone else has this.');
  const done = await transitionHelp(
    ctx.env.DB,
    { orgId: row.org_id, mode: row.mode, id, from: ['open'], version, now: ctx.clock.now() },
    {
      state: 'claimed',
      claimed_by_staff_id: who.staffId,
      claimed_by_scanner_id: who.scannerId,
      claimed_at: ctx.clock.now(),
    },
  );
  if (!done) throw helpError('HELP_TAKEN', 'Someone else has this.');
  ctx.log.info('scan.help.claimed', { orgId: row.org_id, code: row.topic });
  const after = await helpById(ctx.env.DB, row.org_id, row.mode, id);
  if (!after) throw lapsed();
  await ringAll(ctx, actor, after, 'claimed');
  return helpOf(after);
}

/** Give a claimed request back: it is open again, on the same clock. */
export async function releaseHelp(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<ScanHelpRequest> {
  const who = responderOf(actor);
  const row = await helpInReach(ctx, actor, id);
  await requireApprovalsReach(ctx, actor);
  if (row.state === 'open') return helpOf(row);
  assertLive(row);
  if (!sameClaimer(row, who)) throw helpError('HELP_NOT_YOURS', 'You do not hold this.');
  const done = await transitionHelp(
    ctx.env.DB,
    {
      orgId: row.org_id,
      mode: row.mode,
      id,
      from: ['claimed'],
      version: row.version,
      now: ctx.clock.now(),
    },
    {
      state: 'open',
      claimed_by_staff_id: null,
      claimed_by_scanner_id: null,
      claimed_at: null,
      coming_staff_id: null,
      coming_name: null,
    },
  );
  if (!done) throw helpError('HELP_STALE', 'The request changed. Reload.');
  const after = await helpById(ctx.env.DB, row.org_id, row.mode, id);
  if (!after) throw lapsed();
  await ringAll(ctx, actor, after, 'open');
  return helpOf(after);
}
