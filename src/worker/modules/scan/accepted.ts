import {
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

/** The door's side of the set: this scanner's, else the event's. A tag read, with no pass read yet, is judged by it. */
export const doorCodes = (actor: ScanActor): AcceptedResult =>
  acceptedCodesFor({ scanner: actor.settings.checkIn?.acceptedCodes, event: eventLayer(actor) });

/** The pass's side: its own rules, else its template's. Null when the template snapshot is unreadable (fail closed). */
export function passCodes(c: Candidate): AcceptedResult | null {
  const templates = resolveCandidateReadTemplates(c);
  if (!templates) return null;
  return acceptedCodesFor({
    template: templates.active.manifest.scan?.acceptedCodes,
    pass: c.checkInRules?.acceptedCodes,
  });
}

/** The effective set for this candidate at this door, from the one candidate read and the actor. Null: unreadable. */
export function candidateCodes(actor: ScanActor, c: Candidate): AcceptedResult | null {
  const templates = resolveCandidateReadTemplates(c);
  if (!templates) return null;
  return acceptedCodesFor({
    template: templates.active.manifest.scan?.acceptedCodes,
    pass: c.checkInRules?.acceptedCodes,
    scanner: actor.settings.checkIn?.acceptedCodes,
    event: eventLayer(actor),
  });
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
export function kindStop(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
  code: PresentedCode,
): Stop | null {
  if (code === 'static' || code === 'secure-nfc' || code === 'basic-nfc') return null;
  // A void or removal is the stronger refusal: it shows its own reason.
  if (c.pass.status !== 'active' || c.pass.removedAt !== null) return null;
  const set = candidateCodes(actor, c);
  if (set && codeAccepted(set.kinds, code)) return null;
  ctx.log.info('scan.code_refused', { orgId: actor.orgId, code: 'CODE_NOT_ACCEPTED' });
  return stop('refused', 'code_not_accepted');
}

/** A LiveCode whose handle has a row but did not verify: expired where the door takes `live`, else not accepted. */
export function staleStop(ctx: ServiceContext, actor: ScanActor, c: Candidate): Stop {
  const set = candidateCodes(actor, c);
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
export function lookupNeedsApproval(
  actor: ScanActor,
  c: Candidate,
  input: ScanCodeInput,
  matchedBy: Candidate['matchedBy'],
  waive: Waive,
): boolean {
  const looked =
    input.method === 'manual' &&
    ('passId' in input || matchedBy === 'lookup' || matchedBy === 'serial');
  if (!looked || c.rollingOn !== true) return false;
  const set = candidateCodes(actor, c);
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
