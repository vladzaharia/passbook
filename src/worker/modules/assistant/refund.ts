import type { RunOutcome } from './repo-runs.ts';

/** Micro-USD in one credit: 1 credit = US$0.01 of list-price model cost. */
export const MICROS_PER_CREDIT = 10_000;

/**
 * Who pays. The org pays the actual cost when the run ended by its own result, the user's cancel or the
 * run cap; it pays nothing when the platform failed it (refusal, upstream errors, our error, kill switch,
 * a crash with unknown usage). `cost_micros` counts against the platform budget either way.
 */
const ACTUAL: ReadonlySet<RunOutcome> = new Set([
  'done',
  'proposal',
  'question',
  'cancelled',
  'capped',
]);

export const chargesOrg = (outcome: RunOutcome): boolean => ACTUAL.has(outcome);

/** Credits for a total of call costs, rounded up per run. */
export const creditsOf = (costMicros: number): number => Math.ceil(costMicros / MICROS_PER_CREDIT);
