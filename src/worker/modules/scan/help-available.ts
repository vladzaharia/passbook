import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { respondersExist } from './repo-help-reach.ts';
import { staffScope } from './staff-usable.ts';

/** Only a staff scanner or Operator raises `scanner_help`; a kiosk, customer screen or monitor does not. */
export const helpDeviceMayRaise = (actor: ScanActor): boolean =>
  actor.principal === 'scanner' && isStaffDeviceRole(actor.scanner?.deviceRole);

/** Help needs `scanning.approvals` in Live; Test is waived (same rule as `requireApprovalsReach`). */
export async function helpOnFor(ctx: ServiceContext, actor: ScanActor): Promise<boolean> {
  return actor.mode !== 'live' || entitledIn(ctx, actor.orgId, 'scanning.approvals', 'live');
}

/** The one rule for Call manager: the session flag and the raise both ask it. */
export async function helpAvailable(
  ctx: ServiceContext,
  actor: ScanActor,
  responders?: boolean,
): Promise<boolean> {
  if (!helpDeviceMayRaise(actor) || !(await helpOnFor(ctx, actor))) return false;
  if (responders !== undefined) return responders;
  return respondersExist(ctx.env.DB, actor.orgId, staffScope(actor.mode, actor.scanner?.id));
}
