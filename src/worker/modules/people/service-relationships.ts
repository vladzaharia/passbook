import type {
  BeneficiaryInvite,
  ClaimBeneficiary,
  EnrollTestProfile,
  SeatPreview,
} from '../../../shared/contracts/pass-beneficiaries.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileAccess } from './access.ts';
import type { PrepareRelationship, RelationshipInput } from './relationship-types.ts';
import { issuedConditions } from './repo-conditions.ts';
import {
  beneficiaryTarget,
  type ClaimTarget,
  commitRelationship,
  enrollTest,
  invitationTarget,
  issueInvitation,
  nextGeneration,
  openSubject,
  testProfile,
} from './repo-relationships.ts';

async function targetFor(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: { expectedUserId: string; invitation?: string },
) {
  if (session.userId !== input.expectedUserId) throw new ForbiddenError();
  const target = await beneficiaryTarget(
    ctx,
    session,
    passId,
    input.invitation ? await sha256Hex(input.invitation) : undefined,
  );
  if (!target) throw new NotFoundError('Pass unavailable.');
  return target;
}

async function profileFor(ctx: ServiceContext, session: SessionAuth, target: ClaimTarget) {
  if (target.mode === 'live') return profileAccess(ctx, session, true);
  const profile = await testProfile(ctx.env.DB, target, session.userId);
  if (!profile) throw new ForbiddenError('Enable your Test profile first.');
  return profile;
}

export async function previewSeat(
  ctx: ServiceContext,
  session: SessionAuth,
  input: { expectedUserId: string; invitation: string },
): Promise<SeatPreview> {
  if (input.expectedUserId !== session.userId) throw new ForbiddenError();
  const target = await invitationTarget(ctx, session, await sha256Hex(input.invitation));
  if (!target) throw new NotFoundError('Invitation unavailable.');
  return { ...target, ...(await issuedConditions(ctx, target.passId, target.ownerGeneration)) };
}

export async function enrollTestProfile(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: EnrollTestProfile,
) {
  const target = await targetFor(ctx, session, passId, input);
  if (target.mode !== 'test' || !input.optIn) throw new ForbiddenError();
  if (!(await enrollTest(ctx, session, target))) throw new ForbiddenError();
  return { ok: true as const };
}

export async function inviteBeneficiary(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: BeneficiaryInvite,
) {
  const target = await targetFor(ctx, session, passId, input);
  if (target.mode !== input.mode || target.ownerGeneration !== input.ownerGeneration)
    throw new ConflictError();
  const profile = await profileFor(ctx, session, target);
  const invitation = ctx.ids.token();
  const expiresAt = ctx.clock.now() + 15 * 60_000;
  await issueInvitation(
    ctx,
    session,
    target,
    profile,
    input.beneficiarySlot,
    await sha256Hex(invitation),
    expiresAt,
  );
  return { invitation, expiresAt };
}

/** A holder can explicitly claim their own slot. Any other slot needs a single-use invitation. */
export async function linkBeneficiary(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: ClaimBeneficiary,
  prepare: PrepareRelationship,
) {
  const target = await targetFor(ctx, session, passId, input);
  if (
    target.mode !== input.mode ||
    target.ownerGeneration !== input.ownerGeneration ||
    input.beneficiarySlot !== (target.invitation?.slot ?? 'self')
  )
    throw new ConflictError();
  const profile = await profileFor(ctx, session, target);
  const [subject, generation] = await Promise.all([
    openSubject(ctx.env.DB, target, profile),
    nextGeneration(ctx.env.DB, target, input.beneficiarySlot),
  ]);
  if (!generation) throw new ConflictError('This seat already has a beneficiary.');
  const row: RelationshipInput = {
    orgId: target.orgId,
    mode: target.mode,
    passId,
    subjectId: subject?.subjectId ?? ctx.ids.id(),
    subjectLinkId: subject?.linkId ?? ctx.ids.id(),
    beneficiarySlot: input.beneficiarySlot,
    ownerGeneration: target.ownerGeneration,
    relationshipId: ctx.ids.id(),
    relationshipGeneration: generation,
    now: ctx.clock.now(),
  };
  const prepared = await prepare(ctx, row);
  await commitRelationship(ctx, session, target, profile, row, !subject, prepared);
  return {
    passId,
    mode: row.mode,
    beneficiarySlot: row.beneficiarySlot,
    ownerGeneration: row.ownerGeneration,
    relationshipId: row.relationshipId,
    relationshipGeneration: row.relationshipGeneration,
  };
}
