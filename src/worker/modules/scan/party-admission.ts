import type { AdmissionParty } from '../../../shared/contracts/scan-parties.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { act } from './act.ts';
import type { ScanActor } from './actor.ts';
import { credentialTombstoneRefsForInput } from './credential-input.ts';
import { requireProfileScanner } from './profile-checks.ts';
import { approvals, PARTY_TABLES, partyChecks, writeParty } from './repo-party-admission.ts';
import { pendingParty } from './repo-party-options.ts';
import { findCandidates } from './resolve-candidates.ts';

const invalid = () => new ConflictError('Review this admission again.', 'ADMISSION_CHANGED');

function requirePartyDevice(actor: ScanActor) {
  requireProfileScanner(actor);
  const event = actor.event ?? (actor.events?.length === 1 ? actor.events[0]?.event : null);
  if (
    actor.mode !== 'test' ||
    !event?.unitAdmission ||
    !actor.staff ||
    actor.entryTemplateIds?.length ||
    !['desk', 'manager'].includes(actor.role ?? '') ||
    actor.settings.direction === 'out'
  )
    throw new ForbiddenError();
}

export async function reviewParty(
  ctx: ServiceContext,
  actor: ScanActor,
  input: AdmissionParty['input'],
) {
  requirePartyDevice(actor);
  const refs = await credentialTombstoneRefsForInput(ctx, actor.orgId, actor.mode, input);
  const found = await findCandidates(ctx, actor, input, refs);
  const pass = found?.length === 1 ? found[0]?.pass : null;
  if (!pass || pass.mode !== actor.mode || !actor.templateIds.includes(pass.templateId))
    throw invalid();
  const approval = await pendingParty(ctx.env.DB, actor, pass.id, ctx.clock.now());
  if (!approval) throw invalid();
  return approval;
}

export async function admitParty(ctx: ServiceContext, actor: ScanActor, input: AdmissionParty) {
  requirePartyDevice(actor);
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
  if (!member.consumedBy) {
    const review = await reviewParty(ctx, actor, input.input);
    if (review.approvalId !== member.id) throw invalid();
  }
  const now = ctx.clock.now();
  const result = await act(ctx, actor, {
    input: input.input,
    idempotencyKey: input.idempotencyKey,
    actionId: input.actionId,
    clientTs: now,
    partyApproval: member.id,
    direction: 'in',
    gateConds: partyChecks(member, guests, now),
    onWinTables: PARTY_TABLES,
    afterWin: writeParty(ctx, actor, input, member, guests),
  });
  const outcome = result.outcome;
  if (
    outcome.kind !== 'ok' ||
    !outcome.scanId ||
    (member.consumedBy && member.consumedBy !== outcome.scanId)
  )
    throw invalid();
  return {
    receiptId: outcome.scanId,
    admitted: 1 + member.included + guests.length,
    replay: outcome.replay,
  };
}
