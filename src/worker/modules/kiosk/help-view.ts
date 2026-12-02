import type { z } from 'zod';
import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import { KioskHelpViewSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { issueAdmitHandle } from './handles.ts';

export type KioskHelpView = z.infer<typeof KioskHelpViewSchema>;

export const isKioskDevice = (actor: ScanActor): boolean =>
  actor.principal === 'scanner' && isKioskRole(actor.scanner?.deviceRole);

/**
 * What a kiosk is told of its own help request: the state, the expiry and whether staff is on the
 * way. The first read of an approved `kiosk_admit` carries the one handle that redeems it at confirm (K-D18).
 */
export async function kioskHelpView(
  ctx: ServiceContext,
  actor: ScanActor,
  request: ScanHelpRequest,
): Promise<KioskHelpView> {
  const view: KioskHelpView = KioskHelpViewSchema.parse({
    id: request.id,
    state: request.state,
    expiresAt: request.expiresAt,
    onTheWay: request.comingName != null,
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
