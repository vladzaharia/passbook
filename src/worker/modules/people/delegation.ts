import type {
  DelegateRequest,
  DelegationAction,
  RedeemDelegation,
  RevokeDelegation,
} from '../../../shared/contracts/person-delegations.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { first } from '../../platform/db.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  beneficiaryScope,
  changeDelegation,
  createDelegation,
  type Delegation,
  delegationGuard,
  delegationOf,
} from './repo-delegation.ts';

function expected(session: SessionAuth, userId: string) {
  if (session.userId !== userId) throw new ForbiddenError();
}

function summary(d: Delegation) {
  return {
    id: d.id,
    revision: d.revision,
    action: d.action,
    requestId: d.requestId,
    expiresAt: d.expiresAt,
  };
}

export async function delegateRequest(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: DelegateRequest,
) {
  expected(session, input.expectedUserId);
  const scope = await beneficiaryScope(ctx, session, passId, input.requestId);
  if (!scope?.purpose || !scope.audience || !scope.outputs) throw new NotFoundError();
  if (input.expiresAt <= ctx.clock.now()) throw new ConflictError('Choose a future expiry.');
  const invitation = ctx.ids.token();
  const d = {
    ...scope,
    id: ctx.ids.id(),
    revision: 1,
    action: input.action,
    expiresAt: input.expiresAt,
  };
  await createDelegation(ctx, session, d, await sha256Hex(invitation));
  return { ...summary(d), invitation };
}

export async function redeemDelegation(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: RedeemDelegation,
) {
  expected(session, input.expectedUserId);
  const invitation = await sha256Hex(input.invitation);
  const d = await delegationOf(ctx, session, passId, { invitation });
  if (!d) throw new NotFoundError();
  await changeDelegation(ctx, session, d, invitation);
  return { ...summary(d), revision: d.revision + 1 };
}

export async function revokeDelegation(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  id: string,
  input: RevokeDelegation,
) {
  expected(session, input.expectedUserId);
  const d = await delegationOf(ctx, session, passId, { id, beneficiary: true });
  if (!d) throw new NotFoundError();
  if (d.revision !== input.revision) throw new ConflictError();
  await changeDelegation(ctx, session, d);
  return { ok: true as const };
}

export async function authorizeDelegation(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  id: string,
  action: DelegationAction,
  write: boolean,
) {
  const d = await delegationOf(ctx, session, passId, { id, beneficiary: false });
  if (!d || d.action !== action) throw new NotFoundError();
  const proof = delegationGuard(session, d, action, ctx.clock.now(), write);
  if (!(await first(ctx.env.DB, `SELECT 1 WHERE ${proof.sql}`, proof.params)))
    throw new NotFoundError();
  return d;
}
