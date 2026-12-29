import type {
  ProfilePolicyPage,
  ProfilePolicyQuery,
} from '../../../shared/contracts/profile-policy-page.ts';
import {
  type ProfileSharingPolicy,
  ProfileSharingPolicySchema,
} from '../../../shared/contracts/profile-sharing.ts';
import { type AuthContext, modeOf } from '../../platform/auth.ts';
import { ForbiddenError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { authorizeTemplateWrite } from './access.ts';
import { insertProfilePolicy, listProfilePolicies } from './repo-profile-policies.ts';

function testSession(auth: AuthContext): void {
  if (auth.kind !== 'session' || modeOf(auth) !== 'test') throw new ForbiddenError();
}

export async function profilePolicies(
  ctx: ServiceContext,
  auth: AuthContext,
  { orgId, limit, cursor }: ProfilePolicyQuery,
): Promise<ProfilePolicyPage> {
  testSession(auth);
  await authorizeTemplateWrite(ctx, auth, orgId, 'templates:author');
  const match = cursor ? /^([1-9]\d*):([\s\S]{1,64})$/.exec(cursor) : null;
  const version = match ? Number(match[1]) : 0;
  if (cursor && (!match || !Number.isSafeInteger(version)))
    throw new ValidationError('Invalid cursor.', [], 'INVALID_CURSOR');
  const rows = await listProfilePolicies(ctx.env.DB, orgId, match?.[2] ?? '', version, limit + 1);
  const items = rows
    .slice(0, limit)
    .map((json) => ProfileSharingPolicySchema.parse(JSON.parse(json)));
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > limit && last ? `${last.version}:${last.policyId}` : null,
  };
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
