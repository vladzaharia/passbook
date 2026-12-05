import { type PracticeStepId, TRAINING_LIMITS } from '../../../shared/contracts/scan-practice.ts';
import type { ReasonKey, VerdictRef } from '../../../shared/staff-training/rule.ts';
import type { KeyValue } from '../offline/wipe.ts';
import { STEP_BY_ID } from './steps.ts';

const DAY_MS = 86_400_000;

/** After 60 days without a shift the Start card offers "Practice · 1 min". No shift on record: no offer. */
export function rustyOffered(lastShiftAt: number | null, now: number): boolean {
  return lastShiftAt !== null && now - lastShiftAt >= TRAINING_LIMITS.rustyDays * DAY_MS;
}

/** The reason a person practised: the one every done step's verdict names. */
function practisedReasons(done: readonly PracticeStepId[]): Set<string> {
  const out = new Set<string>();
  for (const id of done) {
    const v = STEP_BY_ID[id]?.verdict;
    if (v && 'reason' in v) out.add(v.reason);
  }
  return out;
}

/**
 * The first real yellow, red or grey a person did not practise gets a one-line note, once per reason.
 * `real` is a Live scan or a code outside the kit; practice scans never raise it. Returns the reason to
 * note, or `null`.
 */
export function firstRealNote(o: {
  real: boolean;
  verdict: VerdictRef;
  stepsDone: readonly PracticeStepId[];
  seen: ReadonlySet<string>;
}): ReasonKey | null {
  const v = o.verdict;
  if (!o.real || v.tone === 'green' || !('reason' in v)) return null;
  if (o.seen.has(v.reason) || practisedReasons(o.stepsDone).has(v.reason)) return null;
  return v.reason;
}

export interface SeenNote {
  staffId: string;
  reason: string;
}

/** The reasons a person has already been told about, kept on the device, per staff member. */
export function createSeenNotes(kv: KeyValue<SeenNote>, staffId: string) {
  return {
    async all(): Promise<Set<string>> {
      const rows = await kv.all();
      return new Set(rows.filter((r) => r.staffId === staffId).map((r) => r.reason));
    },
    mark: (reason: string) => kv.set(`${staffId}:${reason}`, { staffId, reason }),
  };
}
