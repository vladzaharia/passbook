import type { Mode } from '../../../shared/contracts/common.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { FeatureNotIncludedError } from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/**
 * Scheduling needs `messages.scheduled`. The broadcast carries a mode, so a Test one is waived (billing
 * AD5); the same plan check in Live refuses it. Sending at once is not scheduling.
 */
export async function assertCanSchedule(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
): Promise<void> {
  if (!(await entitledIn(ctx, orgId, 'messages.scheduled', mode)))
    throw new FeatureNotIncludedError(
      'messages.scheduled',
      featureNotIncluded('messages.scheduled'),
    );
}
