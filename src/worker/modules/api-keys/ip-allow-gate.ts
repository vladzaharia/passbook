import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import { FeatureNotIncludedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** An IP allow list on an organization key needs `api.ipAllow`. Keys already holding one keep it. */
export async function assertIpAllowEntitled(ctx: ServiceContext, orgId: string): Promise<void> {
  if (!isEntitled(await entitlementsOf(ctx, orgId), 'api.ipAllow'))
    throw new FeatureNotIncludedError('api.ipAllow', featureNotIncluded('api.ipAllow'));
}
