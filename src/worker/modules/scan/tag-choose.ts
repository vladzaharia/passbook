import type { ScanTag } from '../../../shared/contracts/nfc-tags.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { doorConfirm } from '../nfc/policy.ts';
import { assuranceOfSystem } from '../nfc/systems/registry.ts';
import { isGuestPass } from './access.ts';
import type { ScanActor, ScanTagAuthority } from './actor.ts';
import { hasAdmissionRules } from './admission.ts';
import { narrowToPass } from './admits.ts';
import type { TagFound } from './evaluate-tag.ts';
import { eventAdmissionReads } from './repo-admission.ts';
import type { Candidate } from './repo-lookup.ts';
import { accepts, matchesEvent } from './resolve-candidates.ts';
import { dropNfcOff } from './resolve-channels.ts';
import { evaluate } from './resolve-evaluate.ts';
import type { TagAction } from './tag-authority.ts';
import { requiresTagConfirmation, reusableAdmission, tagAction } from './tag-confirm.ts';
import { resolveCandidateReadTemplates } from './template-read-snapshot.ts';
import { seatOf, type Ticket, type TicketProof, ticketRevision } from './ticket-choice.ts';

/** Step 5: inside first, active, members before guests, the anchor, oldest, id. */
function ordered(found: Extract<TagFound, { stop: null }>, list: Candidate[]): Candidate[] {
  const rank = (c: Candidate) => [
    found.inside.has(c.pass.id) ? 0 : 1,
    c.pass.status === 'voided' || c.pass.removedAt !== null ? 1 : 0,
    isGuestPass(c) ? 1 : 0,
    c.pass.id === found.tag.binding.passId ? 0 : 1,
    c.pass.createdAt,
  ];
  return [...list].sort((a, b) => {
    const x = rank(a);
    const y = rank(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0);
    return a.pass.id < b.pass.id ? -1 : a.pass.id > b.pass.id ? 1 : 0;
  });
}

/** Only batch passes that need admission anyway. A list session may choose a different event per pass. */
async function selectionHistory(db: D1Database, actor: ScanActor, tried: Candidate[]) {
  const { event, orgId, mode, settings } = actor;
  if (actor.events || !event || event.orgId !== orgId || event.mode !== mode) return;
  const all =
    hasAdmissionRules(settings.checkIn) ||
    settings.direction === 'both' ||
    settings.direction === 'out';
  const ids = tried
    .filter(
      (c) =>
        c.pass.orgId === orgId &&
        c.pass.mode === mode &&
        (all || hasAdmissionRules(c.checkInRules)),
    )
    .map((c) => c.pass.id);
  return eventAdmissionReads(db, orgId, event.id, ids);
}

type Verdict = { kind: 'ok' | 'heads_up' | 'refused'; reason: string | null };

interface Selection {
  passes?: ScanTag['passes'];
  requiresCheck?: boolean;
  soleAction?: TagAction;
}

export interface TagChoice {
  chosen: Candidate;
  actor: ScanActor;
  /** Desk and Manager only: a Door and customer screens never show tag data (§7.2). */
  view: ScanTag | null;
}

/**
 * Evaluate the complete eligible set before choosing. Inside wins for exit and anti-passback.
 * A pin may narrow an eligible set, but cannot bypass a reusable benefit or an outstanding visit.
 */
export async function chooseTagPass(
  ctx: ServiceContext,
  actor: ScanActor,
  found: Extract<TagFound, { stop: null }>,
  options: {
    pin?: string | null;
    actionId?: string;
    direction?: 'in' | 'out';
    confirmed?: boolean;
    ticket?: TicketProof;
    offer?: boolean;
    requireProof?: boolean;
  } = {},
): Promise<TagChoice | { tickets: Ticket[] } | 'ambiguous' | null> {
  const { tag } = found;
  const all = await dropNfcOff(ctx, found.candidates);
  const desk = actor.role === 'desk' || actor.role === 'manager';
  const choice = (
    chosen: Candidate,
    { passes, requiresCheck, soleAction }: Selection = {},
  ): TagChoice => {
    const authority: ScanTagAuthority = {
      tagId: tag.id,
      bindingId: tag.binding.id,
      ...(tag.binding.managed ? { managed: true as const } : {}),
      scope: tag.binding.scope,
      userId: tag.binding.userId,
      passId: chosen.pass.id,
      ownerGeneration: chosen.pass.ownerGeneration,
      selectionRevision: tag.binding.revision,
      tagRef: tag.ref,
      system: tag.system,
      expiresAt: tag.binding.expiresAt,
      assurance: assuranceOfSystem(tag.system),
      type: tag.type,
      confirm: doorConfirm(
        tag.type,
        tag.system,
        actor.settings.tags?.confirmBasic,
        actor.role === 'door' || isKioskRole(actor.scanner?.deviceRole),
      ),
      ...(soleAction ? { soleAction } : {}),
      ...(found.sun ? { sun: found.sun } : {}),
    };
    if (requiresCheck && authority.confirm === 'none') authority.confirm = 'staff';
    const view: ScanTag | null = desk
      ? {
          hint: tag.hint,
          assurance: assuranceOfSystem(tag.system),
          system: tag.system,
          ...(tag.type ? { typeName: tag.type.name } : {}),
          scope: tag.binding.scope,
        }
      : null;
    if (view && tag.binding.scope === 'user' && all.length <= 8) {
      view.count = all.length;
      if (passes) view.passes = passes;
    }
    const admitted = narrowToPass(actor, chosen.pass, ctx.clock.now());
    return { chosen, actor: { ...admitted, tag: authority }, view };
  };
  const pin = options.pin ?? null;
  const first = all[0];
  if (!first || (pin !== null && !all.some((c) => c.pass.id === pin))) return null;
  if (tag.binding.scope === 'pass') return options.ticket ? null : choice(first);
  const taken = all.filter((c) => accepts(actor, c.pass));
  const matched = taken.filter((c) => matchesEvent(actor, c.pass));
  // None here: the first pass gives today's not_accepted or wrong_event.
  const ordering = ordered(found, matched);
  if (options.ticket && !ordering.length) return null;
  if (!ordering.length) return choice(all.find((c) => c.pass.id === pin) ?? taken[0] ?? first);
  // One fob is one person: a pass already inside answers alone, so a second pass never admits again.
  const inside = ordering[0] && found.inside.has(ordering[0].pass.id);
  const tried = inside ? ordering.filter((c) => found.inside.has(c.pass.id)) : ordering;
  if (inside && options.ticket) return null;
  if (inside && tried.length > 1) return 'ambiguous';
  const reusable: Candidate[] = [];
  const ordinary: Candidate[] = [];
  const consuming: Candidate[] = [];
  const checks = new Set<Candidate>();
  const tickets: Ticket[] = [];
  const choosing =
    actor.mode === 'test' &&
    (actor.role === 'desk' || actor.role === 'manager') &&
    !actor.terminal &&
    !isKioskRole(actor.scanner?.deviceRole) &&
    actor.settings.direction !== 'out' &&
    options.direction !== 'out' &&
    !!(options.offer || options.ticket);
  const requested = {
    actionId: options.actionId ?? 'auto',
    direction: options.direction,
    choosing,
  };
  function details(pick: Candidate, verdicts?: Map<string, Verdict>): ScanTag['passes'] {
    if (!desk || inside || all.length > 8) return;
    return [
      ...tried.map((c) => {
        const verdict = verdicts?.get(c.pass.id);
        const state =
          c === pick
            ? 'used'
            : !verdict
              ? 'unchecked'
              : verdict.kind === 'ok'
                ? 'lets_in'
                : 'refused';
        return {
          passId: c.pass.id,
          templateName: resolveCandidateReadTemplates(c)?.active.manifest.name ?? null,
          state,
          reason: state === 'refused' ? (verdict?.reason ?? null) : null,
        } as const;
      }),
      ...all
        .filter((c) => !tried.includes(c))
        .map(
          (c) =>
            ({
              passId: null,
              templateName: null,
              state: 'not_here',
              reason: taken.includes(c) ? 'wrong_event' : 'not_accepted',
            }) as const,
        ),
    ];
  }
  if (tried.length === 1) {
    // The authoritative pass evaluation also checks any new use during a tracked visit.
    const sole = tried[0];
    if (!sole || options.ticket || (pin !== null && pin !== sole.pass.id)) return null;
    return choice(sole, { soleAction: requested, passes: details(sole) });
  }
  const eventAdmissions = await selectionHistory(ctx.env.DB, actor, tried);
  const deferred: Candidate[] = [];
  const verdicts = new Map<string, Verdict>();
  for (const c of tried) {
    const input = { passId: c.pass.id, method: 'nfc' as const };
    const refs = {
      credentialKeysetCommitment: c.credentialKeysetCommitment,
      credentialTombstoneRefs: [],
      otherModeCredentialTombstoneRefs: [],
    };
    const admitted = narrowToPass(actor, c.pass, ctx.clock.now());
    const evaluated = await evaluate(ctx, admitted, input, { direction: options.direction }, refs, {
      candidateRead: { candidates: [structuredClone(c)], eventAdmissions },
    });
    if (evaluated.stop) {
      verdicts.set(c.pass.id, { kind: evaluated.kind, reason: evaluated.reason });
      if (evaluated.kind === 'heads_up') deferred.push(c);
      continue;
    }
    const action = tagAction(admitted, evaluated.found, requested);
    if (!action) {
      verdicts.set(c.pass.id, { kind: 'refused', reason: 'not_accepted' });
      continue;
    }
    verdicts.set(c.pass.id, { kind: 'ok', reason: null });
    if (
      choosing &&
      admitted.event &&
      action !== 'choose' &&
      action.kind === 'check_in' &&
      action.repeat === 'once' &&
      !evaluated.found.access &&
      !c.inBundle
    ) {
      const seat = seatOf(evaluated.found, admitted);
      if (seat)
        tickets.push({ passId: c.pass.id, seat, actionId: action.id, eventId: admitted.event.id });
    }
    const check = requiresTagConfirmation(admitted, evaluated.found, action);
    if (check) checks.add(c);
    if (reusableAdmission(evaluated.found, action)) reusable.push(c);
    else if (check) consuming.push(c);
    else ordinary.push(c);
  }
  const best = [reusable, ordinary, deferred, consuming].find((group) => group.length) ?? [];
  const pinned = best.find((c) => c.pass.id === pin);
  if (pin !== null && !pinned && best.length) return null;
  const pick = pinned ?? best[0] ?? tried.find((c) => c.pass.id === pin) ?? tried[0];
  if (!pick) return null;
  const spends = consuming.includes(pick);
  const canChoose = spends && best.length > 1 && tickets.length === best.length;
  if (options.ticket) {
    if (
      !canChoose ||
      !options.confirmed ||
      !pinned ||
      options.ticket.expiresAt <= ctx.clock.now() ||
      options.ticket.revision !== (await ticketRevision({ tickets, read: found }))
    )
      return null;
    return choice(pinned, { requiresCheck: true });
  }
  if (spends && best.length > 1 && (!pinned || !options.confirmed || options.requireProof))
    return canChoose ? { tickets } : 'ambiguous';
  return choice(pick, { passes: details(pick, verdicts), requiresCheck: checks.has(pick) });
}
