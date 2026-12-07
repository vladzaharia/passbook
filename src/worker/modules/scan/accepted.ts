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
import { cleanCode, codeKeyOf } from './codes.ts';
import type { Candidate } from './repo-lookup.ts';
import { passRollingOn } from './repo-rolling-marks.ts';
import type { Stop } from './resolve.ts';
import { candidateAudit, candidateWallet } from './resolve-candidates.ts';
import { stop, type Waive } from './resolve-policy.ts';
import { ROLE_RANK } from './rules.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';
import { resolveCandidateReadTemplates } from './template-read-snapshot.ts';

/** The event's stored set, when the event row carries one (LC2 stores it); unset until then. */
const eventLayer = (actor: ScanActor) =>
  layerOf((actor.event as { acceptedCodes?: unknown } | null)?.acceptedCodes);

/** The org default (`scan.acceptedCodes`): used only where neither side holds a set (D4, D5). */
export async function orgCodesOf(ctx: ServiceContext, orgId: string) {
  return layerOf((await getOrgSettings(ctx, orgId))['scan.acceptedCodes']);
}

type OrgLayer = ReturnType<typeof layerOf>;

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

/** The door's side of the set, from a read with no pass yet (a tag): this scanner's, else the event's, else the org's. */
export const doorCodesWith = (actor: ScanActor, org: OrgLayer): AcceptedResult =>
  acceptedCodesFor({
    org,
    scanner: actor.settings.checkIn?.acceptedCodes,
    event: eventLayer(actor),
  });

export async function doorCodes(ctx: ServiceContext, actor: ScanActor): Promise<AcceptedResult> {
  return doorCodesWith(actor, await orgCodesOf(ctx, actor.orgId));
}

/** The pass's side: its own rules, else its template's, else the org's. Null when unreadable (fail closed). */
export function passCodesWith(c: Candidate, org: OrgLayer): AcceptedResult | null {
  const layers = gatherLayers(null, c, org);
  return layers && acceptedCodesFor(layers);
}

/** The effective set for this candidate at this door. Null: unreadable. */
export async function candidateCodes(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
): Promise<AcceptedResult | null> {
  const layers = await layersForPass(ctx, actor, c);
  return layers && acceptedCodesFor(layers);
}

/**
 * What the door read. A LiveCode-shaped read is `live`, a print match is `print` (`typed` by hand), a tag is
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
    if (matchedBy === 'print') read = { kind: 'print', method: input.method };
    else if (
      matchedBy !== 'lookup' &&
      matchedBy !== 'serial' &&
      matchedBy !== 'barcode' &&
      (() => {
        const rolled = classifyRollingRead(input.code);
        return rolled.kind === 'rolling' && rolled.credentialAllowed;
      })()
    )
      read = { kind: 'rolling' };
  }
  return codeKindOf(read);
}

/** A read of a kind outside the effective set: a bare refusal that names no pass (D7). Tags are judged apart. */
export async function kindStop(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
  code: PresentedCode,
): Promise<Stop | null> {
  if (code === 'static' || code === 'secure-nfc' || code === 'basic-nfc') return null;
  // A void or removal is the stronger refusal: it shows its own reason.
  if (c.pass.status !== 'active' || c.pass.removedAt !== null) return null;
  const set = await candidateCodes(ctx, actor, c);
  if (set && codeAccepted(set.kinds, code)) return null;
  ctx.log.info('scan.code_refused', { orgId: actor.orgId, code: 'CODE_NOT_ACCEPTED' });
  return stop('refused', 'code_not_accepted');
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
    return stop('refused', 'code_expired');
  }
  ctx.log.info('scan.code_refused', { orgId: actor.orgId, code: 'CODE_NOT_ACCEPTED' });
  return stop('refused', 'code_not_accepted');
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
  if (!looked || c.rollingOn !== true) return false;
  const set = await candidateCodes(ctx, actor, c);
  if (!set?.kinds.every((k) => (DYNAMIC_KINDS as readonly string[]).includes(k))) return false;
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
      matchedBy &&
      (matchedBy === 'scan_code' || matchedBy === 'barcode') &&
      'code' in input &&
      classifyRollingRead(input.code).kind !== 'rolling' &&
      codeKeyOf(cleanCode(input.code)) === one.pass.scanCode &&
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
    ? stop('refused', 'rolling_static', { ...candidateAudit(one), at: null })
    : stop('refused', 'not_found', { stale: true });
}
