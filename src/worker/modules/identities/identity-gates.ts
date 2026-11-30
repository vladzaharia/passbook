import { entitlementsOf, requireEntitled } from '../../platform/entitlements.ts';
import { FeatureLimitError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgIsReadable } from '../orgs/repo.ts';
import { managedIdentityCount } from './repo-provision.ts';

/** The plan includes managed identities (a cap above 0) and one more of this provider fits under it; Apple and Google count apart. */
export async function requireManagedSlot(
  ctx: ServiceContext,
  orgId: string,
  provider: 'apple' | 'google',
): Promise<void> {
  await requireEntitled(ctx, orgId, 'identity.managed');
  const limit = (await entitlementsOf(ctx, orgId))['identity.managed'];
  if (typeof limit !== 'number') return;
  const used = await managedIdentityCount(ctx.env.DB, orgId, provider);
  if (used >= limit) throw new FeatureLimitError({ key: 'identity.managed', limit, used });
}

/** An org's own Apple identity goes to a readable org whose plan includes `identity.own`. */
export async function requireOwnIdentity(ctx: ServiceContext, orgId: string): Promise<void> {
  if (!(await orgIsReadable(ctx.env.DB, orgId)))
    throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
  await requireEntitled(ctx, orgId, 'identity.own');
}
