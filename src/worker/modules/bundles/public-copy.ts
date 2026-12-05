import type { ServiceContext } from '../../platform/service-context.ts';
import { openPersonalizationWindow } from '../apple/repo-personalize-window.ts';
import { recordCopy } from '../channels/gate.ts';

type DeliveredPass = Parameters<typeof recordCopy>[1] &
  Parameters<typeof openPersonalizationWindow>[1];

/** A .pkpass left for the holder: count the copy and open the personalization window. */
export async function recordAppleDelivery(
  ctx: ServiceContext,
  passes: readonly DeliveredPass[],
): Promise<void> {
  for (const pass of passes) {
    await recordCopy(ctx, pass, 'apple');
    await openPersonalizationWindow(ctx, pass);
  }
}
