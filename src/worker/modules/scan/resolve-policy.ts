import type { ScanReason } from '../../../shared/contracts/scan.ts';
import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import type { Candidate } from './repo-lookup.ts';
import type { Found, Stop } from './resolve.ts';
import { ROLE_RANK } from './rules.ts';

/** What an override of an earlier heads-up waives; every other step still runs. */
export interface Waive {
  window?: boolean;
  confirmed?: boolean;
  /** A party confirmation covers the tag, never an independent stop flag. */
  tagConfirmed?: boolean;
  /** A Manager's PIN came with the request; the action's own check verifies it. */
  approved?: boolean;
  direction?: 'in' | 'out';
  /** The access refusal a Manager let through; only this reason is skipped (hard ones never are). */
  access?: string | undefined;
  /** An override lets a pass in: at a tracked zone it is never an exit. */
  override?: boolean;
}

/** Retain pinned action semantics while applying the stricter current authority policy. */
export function currentActions(
  pinned: ResolvedScanAction[],
  active: ResolvedScanAction[],
): ResolvedScanAction[] {
  return pinned.flatMap((action) => {
    const policy = active.find((item) => item.id === action.id && item.kind === action.kind);
    if (!policy) return [];
    return [
      {
        ...action,
        minRole:
          ROLE_RANK[policy.minRole] > ROLE_RANK[action.minRole] ? policy.minRole : action.minRole,
        allowAgain: action.allowAgain && policy.allowAgain,
      },
    ];
  });
}

export const stop = (
  source: Stop['source'],
  kind: Stop['kind'],
  reason: ScanReason,
  more: Partial<Omit<Stop, 'stop' | 'source' | 'kind' | 'reason'>> = {},
): Stop => ({
  stop: true,
  source,
  kind,
  reason,
  pass: null,
  ref: null,
  at: null,
  flags: [],
  found: null,
  ...more,
});

/** A pass or kiosk entry rule refused the scan: no override lifts it. */
export const admissionStop = (
  admission: { reason: ScanReason; at: number | null; flags: string[] },
  known: Parameters<typeof stop>[3],
): Stop =>
  stop(
    'entry',
    admission.reason === 'not_accepted' || admission.reason === 'wrong_event'
      ? 'refused'
      : 'heads_up',
    admission.reason,
    { ...known, at: admission.at, flags: admission.flags, hard: true },
  );

const MINUTE = 60_000;
const instant = (value: unknown): number | null => {
  const t = typeof value === 'string' ? new Date(value).getTime() : Number.NaN;
  return Number.isFinite(t) ? t : null;
};

export function windowStop(actor: ScanActor, found: Found, now: number, waive: Waive): Stop | null {
  const withFound = {
    pass: found.pass,
    ref: found.ref,
    found,
    connectionGeneration: found.connectionGeneration,
  };
  const w = found.scan.window;
  if (w && !waive.window) {
    const from = w.from ? instant(found.pass.personalization[w.from]) : null;
    const until = w.until ? instant(found.pass.personalization[w.until]) : null;
    const opens =
      found.checkInRules?.validFrom !== undefined
        ? found.checkInRules.validFrom
        : from === null
          ? null
          : from - (w.earlyMinutes ?? 0) * MINUTE;
    const closes =
      found.checkInRules?.validUntil !== undefined
        ? found.checkInRules.validUntil
        : until === null
          ? null
          : until + (w.lateMinutes ?? 0) * MINUTE;
    if (opens !== null && now < opens)
      return stop('gate', 'heads_up', 'not_yet_valid', { ...withFound, at: opens });
    if (closes !== null && now > closes)
      return stop('gate', 'heads_up', 'ended', { ...withFound, at: closes });
  }
  const event = actor.event;
  if (event && !waive.window) {
    if (now < event.opensAt)
      return stop('gate', 'heads_up', 'not_yet_valid', { ...withFound, at: event.opensAt });
    if (now > event.closesAt)
      return stop('gate', 'heads_up', 'ended', { ...withFound, at: event.closesAt });
  }
  return null;
}

/** The candidates without retired QuadCode rows; null when every one was retired, which only says the code was replaced. */
export function liveQuadCandidates(
  ctx: ServiceContext,
  orgId: string,
  all: Candidate[],
): Candidate[] | null {
  if (all.length > 0 && all.every((candidate) => candidate.quadRetired)) {
    ctx.log.info('quad.replaced', { orgId, code: 'QUAD_CODE_REPLACED' });
    return null;
  }
  return all.filter((candidate) => !candidate.quadRetired);
}
