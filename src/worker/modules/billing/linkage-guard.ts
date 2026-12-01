import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgAdminIds, orgPlan, stubAdminOrgs } from './repo-linkage.ts';

/** The plan id of Stub. */
export const STUB_PLAN = 'trial';

/** A person administers at most one Stub org (AD11). `exceptOrgId` is the org being changed. */
export async function assertStubSlot(
  ctx: ServiceContext,
  userId: string,
  exceptOrgId: string | null,
): Promise<void> {
  if ((await stubAdminOrgs(ctx.env.DB, userId, exceptOrgId)).length === 0) return;
  throw new ConflictError(
    'This person already administers a Stub organization. Move one of them to a paid plan.',
    'STUB_ONE_PER_ADMIN',
  );
}

/** Org create: the creator becomes the org's admin. */
export async function guardOrgCreate(
  ctx: ServiceContext,
  preset: string,
  creatorUserId: string | null,
): Promise<void> {
  if (preset === STUB_PLAN && creatorUserId) await assertStubSlot(ctx, creatorUserId, null);
}

/** Membership grant: a new org admin of a Stub org. */
export async function guardMembershipGrant(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  roles: readonly string[],
): Promise<void> {
  if (!roles.includes('org_admin')) return;
  if ((await orgPlan(ctx.env.DB, orgId))?.plan !== STUB_PLAN) return;
  await assertStubSlot(ctx, userId, orgId);
}

/** Plan change: every admin of an org moving to Stub must hold no other Stub org. */
export async function guardPlanChange(
  ctx: ServiceContext,
  orgId: string,
  toPlan: string,
): Promise<void> {
  if (toPlan !== STUB_PLAN) return;
  for (const { user_id } of await orgAdminIds(ctx.env.DB, orgId))
    await assertStubSlot(ctx, user_id, orgId);
}
