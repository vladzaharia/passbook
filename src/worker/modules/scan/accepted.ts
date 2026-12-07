import { z } from 'zod';
import {
  type AcceptedLayers,
  acceptedCodesFor,
  type CodeRead,
  codeAccepted,
  codeKindOf,
  DYNAMIC_KINDS,
  layerOf,
} from '../../../shared/accepted-codes.ts';
import type {
  AcceptedResult,
  LiveCodeOutcome,
  PresentedCode,
} from '../../../shared/contracts/accepted-codes.ts';
import type { ScanCodeInput } from '../../../shared/contracts/scan-act.ts';
import { classifyRollingRead } from '../../../shared/rolling-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import type { ScanActor } from './actor.ts';
import { candidateAudit } from './candidate-audit.ts';
import type { Candidate } from './repo-lookup.ts';
import { passRollingOn } from './repo-rolling-marks.ts';
import type { Stop } from './resolve.ts';
import { candidateWallet } from './resolve-candidates.ts';
import { stop, type Waive } from './resolve-policy.ts';
import { ROLE_RANK } from './rules.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';
import { resolveCandidateReadTemplates } from './template-read-snapshot.ts';

/** The event's stored set, when the event row carries one (LC2 stores it); unset until then. */
const EventCodesSchema = z.object({ acceptedCodes: z.unknown().optional() });
const eventLayer = (actor: ScanActor) => {
  const parsed = EventCodesSchema.safeParse(actor.event);
  return parsed.success ? layerOf(parsed.data.acceptedCodes) : null;
};

/** The org default (`scan.acceptedCodes`): used only where neither side holds a set (D4, D5). */
export async function orgCodesOf(ctx: ServiceContext, orgId: string) {
  return layerOf((await getOrgSettings(ctx, orgId))['scan.acceptedCodes']);
}

type OrgLayer = ReturnType<typeof layerOf>;

/**
 * The one D4 merge, for every caller that holds layers but no Candidate (the roster, replay): each side takes its
 * most specific value, the sides intersect, the org default applies only where neither side holds a set.
 * Pure: no reads. `gatherLayers` fills the layers for a candidate and every door check goes through here.
 */
export const mergeAcceptedLayers = (layers: AcceptedLayers): AcceptedResult =>
  acceptedCodesFor(layers);

/**
 * Every layer for one pass at one door: org, template, pass, scanner, event. The one place the layers are
 * gathered, for the online door, the roster and batch replay. The template is the pinned version, the one
 * the check-in rules read (`resolve.ts`: `scanOf(verified.pinned.manifest)`). Null when the template
 * snapshot is unreadable (fail closed). Without an actor only the pass side and the org apply.
 */
export function gatherLayers(
  actor: ScanActor | null,
  c: Candidate,
  org: OrgLayer,
): AcceptedLayers | null {
  const templates = resolveCandidateReadTemplates(c);
  if (!templates) return null;
  return {
    org,
    template: templates.pinned.manifest.scan?.acceptedCodes,
    pass: c.checkInRules?.acceptedCodes,
    ...(actor ? { scanner: actor.settings.checkIn?.acceptedCodes, event: eventLayer(actor) } : {}),
  };
}

/** `gatherLayers` with the org default read from settings. */
export async function layersForPass(
  ctx: ServiceContext,
  actor: ScanActor | null,
  c: Candidate,
): Promise<AcceptedLayers | null> {
  return gatherLayers(actor, c, await orgCodesOf(ctx, c.pass.orgId));
}

/** The door's own side of the set, from a read with no pass yet (a tag): this scanner's, else the event's. All five when neither holds one. */
export const doorCodesOf = (actor: ScanActor): AcceptedResult =>
  mergeAcceptedLayers({
    scanner: actor.settings.checkIn?.acceptedCodes,
    event: eventLayer(actor),
  });

/** The pass's side: its own rules, else its template's, else the org's. Null when unreadable (fail closed). */
export function passCodesWith(c: Candidate, org: OrgLayer): AcceptedResult | null {
  const layers = gatherLayers(null, c, org);
  return layers && mergeAcceptedLayers(layers);
}

/** The effective set for this candidate at this door. Null: unreadable. */
export async function candidateCodes(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
): Promise<AcceptedResult | null> {
  const layers = await layersForPass(ctx, actor, c);
  return layers && mergeAcceptedLayers(layers);
}

/**
 * What the door read. A LiveCode-shaped read is `live`, a print match is `print` (`typed` by hand), a QuadCode match is `typed`, a tag is
 * its assurance, everything else (a scan code, barcode, lookup, serial or picked pass) is `static`.
 */
export function readKindOf(
  actor: ScanActor,
  input: ScanCodeInput,
  matchedBy: Candidate['matchedBy'],
): PresentedCode {
  let read: CodeRead = { kind: 'static' };
  if (actor.tag) read = { kind: 'tag', assurance: actor.tag.assurance };
  else if ('code' in input) {
    // `method` is the client's word: print and typed are both static, never a security boundary (D2).
    if (classifyRollingRead(input.code).kind === 'rolling') read = { kind: 'rolling' };
    else if (matchedBy === 'print') read = { kind: 'print', method: input.method };
    // A QuadCode is only ever typed by hand: it is held to the door's `typed` kind.
    else if (matchedBy === 'quad') read = { kind: 'print', method: 'manual' };
  }
  return codeKindOf(read);
}

/** A read of a kind outside the effective set: a bare refusal that names no pass (D7). Tags are judged apart. */
export async function kindStop(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
  code: PresentedCode,
  live?: 'verified' | 'stale',
): Promise<Stop | null> {
  if (code === 'static' || code === 'secure-nfc' || code === 'basic-nfc') return null;
  // A void or removal is the stronger refusal and shows its own reason; `evaluate` refuses an inactive pass
  // right after this check, so skipping it here never admits.
  if (c.pass.status !== 'active' || c.pass.removedAt !== null) return null;
  // A LiveCode the door did not verify (a stale value, or a path that never ran the check) is never accepted.
  if (code === 'live' && live !== 'verified') return await staleStop(ctx, actor, c);
  const set = await candidateCodes(ctx, actor, c);
  if (set && codeAccepted(set.kinds, code)) return null;
  ctx.log.info('scan.code_refused', { orgId: actor.orgId, code: 'CODE_NOT_ACCEPTED' });
  return stop('gate', 'refused', 'code_not_accepted');
}

/** A LiveCode whose handle has a row but did not verify: expired where the door takes `live`, else not accepted. */
export async function staleStop(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
): Promise<Stop> {
  const set = await candidateCodes(ctx, actor, c);
  if (set?.kinds.includes('live')) {
    ctx.log.info('scan.live_code_stale', { orgId: actor.orgId, code: 'LIVE_CODE_STALE' });
    return stop('gate', 'refused', 'code_expired');
  }
  ctx.log.info('scan.code_refused', { orgId: actor.orgId, code: 'CODE_NOT_ACCEPTED' });
  return stop('gate', 'refused', 'code_not_accepted');
}

/**
 * A name search or a typed serial or number is not a kind (D2). On a LiveCode pass whose door set is only
 * dynamic kinds it still needs a Manager: a heads-up through approvals, never a refusal.
 */
export async function lookupNeedsApproval(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
  input: ScanCodeInput,
  matchedBy: Candidate['matchedBy'],
  waive: Waive,
): Promise<boolean> {
  const looked =
    input.method === 'manual' &&
    ('passId' in input || matchedBy === 'lookup' || matchedBy === 'serial');
  if (!looked) return false;
  // Unknown facts fail closed: the pass's LiveCode state is read when the candidate does not carry it, and an
  // unreadable set asks for approval.
  const rollingOn =
    c.rollingOn ?? (await passRollingOn(ctx.env.DB, c.pass.orgId, c.pass.mode, c.pass.id));
  if (!rollingOn) return false;
  const set = await candidateCodes(ctx, actor, c);
  if (set && !set.kinds.every((k) => (DYNAMIC_KINDS as readonly string[]).includes(k)))
    return false;
  return !(waive.approved || (actor.role !== null && ROLE_RANK[actor.role] >= ROLE_RANK.manager));
}

/** An out-parameter `evaluate` fills: what the door read. */
export interface SeenRead {
  code?: PresentedCode;
}

/**
 * `outcome.code` for every read; `outcome.liveCode` only when the evaluated pass has LiveCode on, and never for
 * a refusal that names no pass.
 */
export function withCodeFacts<T extends Pick<ScanEvaluation, 'outcome' | 'evaluatedSnapshot'>>(
  evaluation: T,
  seen: SeenRead,
): T {
  const code = seen.code;
  if (!code) return evaluation;
  const liveCode: LiveCodeOutcome | undefined =
    evaluation.evaluatedSnapshot?.rollingOn === true
      ? code === 'live'
        ? 'verified'
        : 'other'
      : undefined;
  return {
    ...evaluation,
    outcome: { code, ...(liveCode ? { liveCode } : {}), ...evaluation.outcome },
  };
}

/** A rolling pass's static scan code is old: the live code, or the print code, is what the door takes (BL12b). */
export async function rollingStaticStop(
  ctx: ServiceContext,
  actor: ScanActor,
  one: Candidate,
  input: ScanCodeInput,
  matchedBy: Candidate['matchedBy'],
): Promise<Stop | null> {
  if (
    !(
      // A pass's static code in any carrier (QR, barcode): the lookup already matched it, so no second derivation here.
      (matchedBy === 'scan_code' || matchedBy === 'barcode') &&
      'code' in input &&
      classifyRollingRead(input.code).kind !== 'rolling' &&
      // A void or removal is the stronger refusal: it shows its own reason.
      one.pass.status === 'active' &&
      one.pass.removedAt === null &&
      (one.rollingOn ??
        (await passRollingOn(ctx.env.DB, one.pass.orgId, one.pass.mode, one.pass.id)))
    )
  )
    return null;
  ctx.log.info('scan.rolling_static_refused', {
    orgId: actor.orgId,
    code: 'ROLLING_STATIC_REFUSED',
  });
  return candidateWallet(one)
    ? stop('gate', 'refused', 'rolling_static', { ...candidateAudit(one), at: null })
    : stop('gate', 'refused', 'not_found', { stale: true });
}
