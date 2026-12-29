import type {
  ClaimCarrier,
  Commission,
  Handoff,
  HolderAction,
  Issue,
} from '../../../shared/contracts/carriers.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireAdministrator } from '../credential-offline/record-keys.ts';
import { tagsRefusal } from '../nfc/policy.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { commissionStock, issueAnonymous, saveHandoff } from './repo.ts';
import { claimRegistered } from './repo-assignment.ts';
import {
  beneficiaryPasses,
  changeCard,
  changeSharedCard,
  holderControl,
  listHolderCards,
} from './repo-holder.ts';
import { availableStock } from './repo-stock.ts';

function authorize(authority: TenantPassWrite) {
  if (
    authority.kind !== 'session' ||
    authority.mode !== 'test' ||
    authority.capability !== 'passes:operate'
  )
    throw new ForbiddenError();
}

export async function stock(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  passId: string,
  cursor?: string,
) {
  if (
    authority.kind !== 'session' ||
    authority.mode !== 'test' ||
    authority.capability !== 'org:manage'
  )
    throw new ForbiddenError();
  return availableStock(ctx, authority, passId, cursor);
}

export async function commission(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  input: Commission,
) {
  if ('blank' in input) {
    if (authority.kind !== 'session') throw new ForbiddenError();
    requireAdministrator(authority, authority.orgId);
    const refusal = await tagsRefusal(ctx, authority.orgId);
    if (refusal) throw refusal;
    await ensureCredentialRefKeyset(ctx.env.DB, ctx.env);
    const blank = await tagRef(ctx.env, authority.orgId, 'test', input.blank.uid);
    return commissionStock(ctx, authority, {
      lotId: input.lotId,
      condition: input.condition,
      blank,
    });
  }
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
  const handoffDigest = await sha256Hex(input.handoff);
  if (input.sharedProof) {
    const verifier = ctx.env.CARRIER_VERIFIER;
    if (!verifier?.claim) throw new ForbiddenError();
    return verifier.claim({
      holderId: session.userId,
      sessionHash: session.sessionId,
      passId,
      handoffDigest,
      proof: input.sharedProof,
    });
  }
  return claimRegistered(ctx, session, passId, handoffDigest);
}

export function guestCardPasses(ctx: ServiceContext, session: SessionAuth) {
  return beneficiaryPasses(ctx, session);
}

export async function cards(ctx: ServiceContext, session: SessionAuth, passId: string) {
  const view = await listHolderCards(ctx, session, passId);
  if (view.sharedCard && !ctx.env.CARRIER_VERIFIER?.reserve) view.sharedCard.usable = false;
  return view;
}
export async function controlCard(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: HolderAction,
) {
  if (input.expectedUserId !== session.userId) throw new ForbiddenError();
  if (!('assignmentId' in input)) {
    await changeSharedCard(ctx, session, passId, input);
    return { ok: true as const };
  }
  const target = await holderControl(ctx, session, passId, input);
  if (input.operation === 'replace')
    await claimRegistered(ctx, session, passId, await sha256Hex(input.handoff), target.control);
  else await changeCard(ctx, session, passId, target);
  return { ok: true as const };
}
