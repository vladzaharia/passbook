import type { Mode } from '../../../shared/contracts/common.ts';
import { valuesInMode } from '../../../shared/contracts/entitlements/test-waivable.ts';
import type { ScanSurface } from '../../../shared/contracts/scan-device.ts';
import { entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * The layouts the plan allows in this mode: Handheld always, Console with `scanning.desk` (waived
 * in Test). The input to the arrangement resolver, not the arrangement.
 */
export async function allowedSurfacesFor(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
): Promise<ScanSurface[]> {
  const values = valuesInMode(await entitlementsOf(ctx, orgId), mode);
  return isEntitled(values, 'scanning.desk') ? ['phone', 'operator'] : ['phone'];
}
