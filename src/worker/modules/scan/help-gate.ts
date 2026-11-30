import { requireEntitled } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';

/** Help and remote approval need `scanning.approvals` in Live, so a downgraded org stops being reachable. Test is waived. */
export async function requireApprovalsReach(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  if (actor.mode === 'live') await requireEntitled(ctx, actor.orgId, 'scanning.approvals');
}
