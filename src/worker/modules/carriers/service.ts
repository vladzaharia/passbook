import type {
  ClaimCarrier,
  Commission,
  Handoff,
  Issue,
} from '../../../shared/contracts/carriers.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { commissionStock, issueAnonymous, saveHandoff } from './repo.ts';
import { claimRegistered } from './repo-assignment.ts';

function authorize(authority: TenantPassWrite) {
  if (
    authority.kind !== 'session' ||
    authority.mode !== 'test' ||
    authority.capability !== 'passes:operate'
  )
    throw new ForbiddenError();
}

export async function commission(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  input: Commission,
) {
  authorize(authority);
  return commissionStock(ctx, authority, input);
}

export async function handoff(ctx: ServiceContext, authority: TenantPassWrite, input: Handoff) {
  authorize(authority);
  const handoff = ctx.ids.token();
  const expiresAt = ctx.clock.now() + 15 * 60_000;
  await saveHandoff(ctx, authority, input, await sha256Hex(handoff), expiresAt);
  return { handoff, expiresAt };
}

export async function issue(ctx: ServiceContext, authority: TenantPassWrite, input: Issue) {
  authorize(authority);
  return issueAnonymous(ctx, authority, input);
}

export async function claim(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: ClaimCarrier,
) {
  if (session.userId !== input.expectedUserId) throw new ForbiddenError();
  return claimRegistered(ctx, session, passId, await sha256Hex(input.handoff));
}
