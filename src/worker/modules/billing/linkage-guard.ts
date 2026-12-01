import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgAdminIds, orgPlan, stubAdminOrgs } from './repo-linkage.ts';

/** The plan id of Stub. */
export const STUB_PLAN = 'trial';

export const stubSlotTaken = () =>
  new ConflictError(
    'This person already administers a Stub organization. Move one of them to a paid plan.',
    'STUB_ONE_PER_ADMIN',
  );

/**
 * The guards below read first so the refusal can say why, but a read does not hold against a concurrent write. The
 * atomic guard is the set of triggers in migration 0384, which abort the writing batch itself. Wrap each write that can
 * make an org admin of a Stub org in this, so that abort answers `STUB_ONE_PER_ADMIN`.
 */
export async function withStubSlot<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isStubSlotAbort(error)) throw stubSlotTaken();
    throw error;
  }
}

export function isStubSlotAbort(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; depth++, e = e.cause)
    if (e.message.includes('STUB_ONE_PER_ADMIN')) return true;
  return false;
}

/** A person administers at most one Stub org (AD11). `exceptOrgId` is the org being changed. */
export async function assertStubSlot(
  ctx: ServiceContext,
  userId: string,
  exceptOrgId: string | null,
): Promise<void> {
  if ((await stubAdminOrgs(ctx.env.DB, userId, exceptOrgId)).length === 0) return;
  throw stubSlotTaken();
}

/** Org create: the creator becomes the org's admin. */
export async function guardOrgCreate(
  ctx: ServiceContext,
  preset: string,
  creatorUserId: string | null,
): Promise<void> {
  if (preset === STUB_PLAN && creatorUserId) await assertStubSlot(ctx, creatorUserId, null);
}

/** Membership grant or role replacement: a new org admin of a Stub org. */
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

/** An org coming back (reopened or unsuspended) is a live Stub again: its admins must hold no other one. */
export async function guardReactivate(ctx: ServiceContext, orgId: string): Promise<void> {
  if ((await orgPlan(ctx.env.DB, orgId))?.plan === STUB_PLAN)
    await guardPlanChange(ctx, orgId, STUB_PLAN);
}
