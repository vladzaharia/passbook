import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { ScanInput } from '../../../shared/contracts/scan-act.ts';
import type { AdmissionParty } from '../../../shared/contracts/scan-parties.ts';
import { canOfferParty } from '../../../shared/scan-party-review.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import { act } from './act.ts';
import type { ActRequestInput } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { narrowToRecorded } from './admits.ts';
import { credentialTombstoneRefsForInput } from './credential-input.ts';
import { partyAction, partyDevice } from './party-action.ts';
import { checkPartyGuests } from './party-guest-policy.ts';
import { approvals, PARTY_TABLES, partyChecks, writeParty } from './repo-party-admission.ts';
import { pendingParty } from './repo-party-options.ts';
import { currentPartyReceipt } from './repo-party-replay.ts';
import { foundOf } from './resolve.ts';
import { findCandidates } from './resolve-candidates.ts';
import { actTag, resolveTag } from './resolve-tag.ts';

const invalid = () => new ConflictError('Review this admission again.', 'ADMISSION_CHANGED');

function reviewable(outcome: ScanOutcome, tagCheckOnly?: true) {
  return canOfferParty(outcome) && (outcome.kind === 'ready' || tagCheckOnly === true);
}

// The hint goes only to this staff device after publishing the ordinary outcome.
export async function withPartyReview(
  ctx: ServiceContext,
  actor: ScanActor,
  input: ScanInput,
  outcome: ScanOutcome,
  tagCheckOnly?: true,
): Promise<ScanOutcome> {
  if (
    !reviewable(outcome, tagCheckOnly) ||
    !outcome.card ||
    !partyDevice(actor) ||
    ('tag' in input ? !outcome.tag : input.method !== 'camera' && input.method !== 'wedge')
  )
    return outcome;
  return (await pendingParty(ctx.env.DB, actor, outcome.card.passId, ctx.clock.now()))
    ? { ...outcome, partyReady: true }
    : outcome;
}

export async function reviewParty(
  ctx: ServiceContext,
  actor: ScanActor,
  input: AdmissionParty['input'],
) {
  if (!partyDevice(actor)) throw new ForbiddenError();
  if ('tag' in input) {
    const { outcome, tagCheckOnly } = await resolveTag(ctx, actor, {
      input,
      idempotencyKey: ctx.ids.ordered(),
      clientTs: ctx.clock.now(),
    });
    // A plain NDEF link can identify a pass but cannot present a bound card.
    if (!reviewable(outcome, tagCheckOnly) || !outcome.tag || !outcome.card) throw invalid();
    const approved = await pendingParty(ctx.env.DB, actor, outcome.card.passId, ctx.clock.now());
    if (!approved) throw invalid();
    return approved;
  }
  const candidate = await partyCandidate(ctx, actor, input);
  const approval = await pendingParty(ctx.env.DB, actor, candidate.pass.id, ctx.clock.now());
  if (!approval) throw invalid();
  return approval;
}

async function partyCandidate(
  ctx: ServiceContext,
  actor: ScanActor,
  input: Exclude<AdmissionParty['input'], { tag: unknown }> | { method: 'manual'; passId: string },
) {
  const refs = await credentialTombstoneRefsForInput(ctx, actor.orgId, actor.mode, input);
  const candidates = await findCandidates(ctx, actor, input, refs);
  const candidate = candidates?.length === 1 ? candidates[0] : null;
  if (
    !candidate ||
    candidate.pass.mode !== actor.mode ||
    !actor.templateIds.includes(candidate.pass.templateId)
  )
    throw invalid();
  return candidate;
}

export async function admitParty(ctx: ServiceContext, actor: ScanActor, input: AdmissionParty) {
  if (!partyDevice(actor)) throw new ForbiddenError();
  if (input.actionId !== 'check_in') throw invalid();
  if (input.continuation && 'tag' in input.input) throw invalid();
  const selected = await approvals(ctx.env.DB, actor, input);
  const member = selected.find((p) => p.id === input.approvalId && p.role === 'member');
  if (!member) throw invalid();
  const guests = selected.filter((p) => p.role === 'guest');
  const ids = JSON.parse(member.guestApprovals) as string[];
  if (
    guests.length !== ids.length ||
    guests.some((g) => !ids.includes(g.id)) ||
    new Set(selected.map((p) => p.passId)).size !== selected.length ||
    member.included + guests.length < 1 ||
    member.included + guests.length > 2 ||
    selected.some(
      (p) =>
        p.consumedBy !== member.consumedBy || (!p.consumedBy && p.expiresAt <= ctx.clock.now()),
    )
  )
    throw invalid();
  let admission: ActRequestInput['partyAction'];
  if (!member.consumedBy) {
    const review = await pendingParty(ctx.env.DB, actor, member.passId, ctx.clock.now());
    if (review?.approvalId !== member.id) throw invalid();
    // Read policy before claiming the operation or spending a tag. The action grant still
    // verifies the actual presentation and resolves the pinned action again.
    const candidate = await partyCandidate(
      ctx,
      actor,
      'tag' in input.input ? { method: 'manual', passId: member.passId } : input.input,
    );
    const scoped = narrowToRecorded(actor, member.scopeId, member.templateId);
    if (!scoped || candidate.pass.id !== member.passId) throw invalid();
    const found = await foundOf(ctx, candidate, scoped);
    const action = found && partyAction(found);
    if (!action) throw invalid();
    admission = { passId: member.passId, scopeId: member.scopeId, actionId: action.id };
  }
  const eligibility = member.consumedBy
    ? undefined
    : await checkPartyGuests(ctx, actor, member, guests);
  if (eligibility === null) throw invalid();
  const now = ctx.clock.now();
  const request: Omit<ActRequestInput, 'input'> = {
    idempotencyKey: input.idempotencyKey,
    actionId: input.actionId,
    clientTs: now,
    partyApproval: member.id,
    partyAction: admission,
    direction: 'in',
    ...(input.continuation ? { continuation: input.continuation } : {}),
    partyGuests: eligibility,
    partyGrant: (at) => ({
      gateConds: partyChecks(member, guests, at),
      afterWin: writeParty(ctx, actor, input, member, guests, at),
    }),
    onWinTables: PARTY_TABLES,
  };
  // The approval pins the member. The ordinary tag grant proves it again as the group enters.
  const result =
    'tag' in input.input
      ? await actTag(ctx, actor, {
          ...request,
          input: { ...input.input, passId: member.passId },
          confirmed: true,
        })
      : await act(ctx, actor, { ...request, input: input.input });
  const outcome = result.outcome;
  if (
    outcome.kind !== 'ok' ||
    !outcome.scanId ||
    (member.consumedBy && member.consumedBy !== outcome.scanId)
  )
    throw invalid();
  const replayActor = outcome.replay
    ? narrowToRecorded(actor, member.scopeId, member.templateId)
    : actor;
  if (
    outcome.replay &&
    (!replayActor ||
      !(await currentPartyReceipt(
        ctx,
        replayActor,
        member,
        guests,
        input.idempotencyKey,
        outcome.scanId,
        input.continuation,
      )))
  )
    throw invalid();
  if (
    !outcome.replay &&
    guests.some((guest) => guest.profileFirstUse) &&
    profileEnabledForScanner(ctx, 'delivery', actor)
  ) {
    for (const guest of guests) {
      if (!guest.profileFirstUse) continue;
      ctx.waitUntil(
        ctx.env.JOBS.send({
          kind: 'profile.first_use',
          orgId: actor.orgId,
          passId: guest.passId,
        }),
      );
    }
  }
  return {
    receiptId: outcome.scanId,
    counts: outcome.replay ? null : outcome.counts,
    admitted: 1 + member.included + guests.length,
    replay: outcome.replay,
  };
}
