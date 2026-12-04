import type { z } from 'zod';
import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import { KioskHelpViewSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { openAt } from '../scan/session-hours.ts';
import { issueAdmitHandle } from './handles.ts';
import { kioskSettingsOf } from './lookup-gate.ts';
import { answererSignedIn, helpEndpointOn } from './repo-help-route.ts';

export type KioskHelpView = z.infer<typeof KioskHelpViewSchema>;

export const isKioskDevice = (actor: ScanActor): boolean =>
  actor.principal === 'scanner' && isKioskRole(actor.scanner?.deviceRole);

/** Whether help can reach anyone now (K-D20): staffed hours, and a connected Desk or Manager signed in, or a connection set. */
async function onTheWayOf(
  ctx: ServiceContext,
  actor: ScanActor,
  request: ScanHelpRequest,
  responders: number,
): Promise<boolean> {
  if (request.comingName != null) return true;
  const staffedHours = kioskSettingsOf(actor)?.staffedHours;
  const timeZone = actor.scanner?.timeZone ?? 'America/Los_Angeles';
  if (
    staffedHours &&
    !openAt({ time_zone: timeZone, hours: JSON.stringify(staffedHours) }, ctx.clock.now())
  )
    return false;
  if (
    responders > 0 &&
    (await answererSignedIn(ctx.env.DB, {
      orgId: actor.orgId,
      mode: actor.mode,
      sessionId: request.sessionId,
      needs: request.needs,
      now: ctx.clock.now(),
    }))
  )
    return true;
  return (
    request.topic === 'kiosk_help' && (await helpEndpointOn(ctx.env.DB, actor.orgId, actor.mode))
  );
}

/**
 * What a kiosk is told of its own help request: the state, the expiry and whether staff is on the
 * way. The first read of an approved `kiosk_admit` carries the one handle that redeems it at confirm (K-D18).
 */
export async function kioskHelpView(
  ctx: ServiceContext,
  actor: ScanActor,
  request: ScanHelpRequest,
  responders = 0,
): Promise<KioskHelpView> {
  const view: KioskHelpView = KioskHelpViewSchema.parse({
    id: request.id,
    state: request.state,
    expiresAt: request.expiresAt,
    onTheWay: await onTheWayOf(ctx, actor, request, responders),
  });
  const left = (request.grantExpiresAt ?? 0) - ctx.clock.now();
  if (
    request.topic !== 'kiosk_admit' ||
    request.state !== 'approved' ||
    !request.passId ||
    left <= 0
  )
    return view;
  // Once per request: a poll after the first gets no handle, and a spent one is never replaced.
  const handle = await issueAdmitHandle(ctx, actor, {
    passId: request.passId,
    helpRequestId: request.id,
    ttlMs: left,
  });
  return KioskHelpViewSchema.parse(handle ? { ...view, handle } : view);
}
