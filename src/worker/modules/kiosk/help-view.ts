import type { z } from 'zod';
import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import type { KioskHelpViewSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { issueHandles } from './handles.ts';

export type KioskHelpView = z.infer<typeof KioskHelpViewSchema>;

export const isKioskDevice = (actor: ScanActor): boolean =>
  actor.principal === 'scanner' && isKioskRole(actor.scanner?.deviceRole);

/**
 * What a kiosk is told of its own help request: the state, the expiry and whether staff is on the
 * way. An approved `kiosk_admit` carries the handle that redeems it at confirm (K-D18).
 */
export async function kioskHelpView(
  ctx: ServiceContext,
  actor: ScanActor,
  request: ScanHelpRequest,
): Promise<KioskHelpView> {
  const view: KioskHelpView = {
    id: request.id,
    state: request.state,
    expiresAt: request.expiresAt,
    onTheWay: request.comingName != null,
  };
  const left = (request.grantExpiresAt ?? 0) - ctx.clock.now();
  if (
    request.topic !== 'kiosk_admit' ||
    request.state !== 'approved' ||
    !request.passId ||
    left <= 0
  )
    return view;
  const [handle] = await issueHandles(ctx, actor, [
    { passId: request.passId, purpose: 'admit', helpRequestId: request.id, ttlMs: left },
  ]);
  return handle ? { ...view, handle } : view;
}
