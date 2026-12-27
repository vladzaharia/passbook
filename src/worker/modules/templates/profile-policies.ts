import {
  type ProfileSharingPolicy,
  ProfileSharingPolicySchema,
} from '../../../shared/contracts/profile-sharing.ts';
import { type AuthContext, modeOf } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { authorizeTemplateWrite } from './access.ts';
import { insertProfilePolicy, listProfilePolicies } from './repo-profile-policies.ts';

function testSession(auth: AuthContext): void {
  if (auth.kind !== 'session' || modeOf(auth) !== 'test') throw new ForbiddenError();
}

export async function profilePolicies(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
): Promise<ProfileSharingPolicy[]> {
  testSession(auth);
  await authorizeTemplateWrite(ctx, auth, orgId, 'templates:author');
  return (await listProfilePolicies(ctx.env.DB, orgId)).map((json) =>
    ProfileSharingPolicySchema.parse(JSON.parse(json)),
  );
}

export async function approveProfilePolicy(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  policy: ProfileSharingPolicy,
): Promise<ProfileSharingPolicy> {
  testSession(auth);
  const authority = await authorizeTemplateWrite(ctx, auth, orgId, 'templates:review');
  if (authority.kind !== 'session') throw new ForbiddenError();
  await insertProfilePolicy(ctx, orgId, policy, authority);
  return policy;
}
