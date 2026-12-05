import type { BilledMeterId, PlanId } from '../../catalog/types.ts';
import type { StatementLineKind } from '../../contracts/billing-statements.ts';
import { sumMinor } from './money.ts';
import { rateCore, withCredits } from './rate-month.ts';
import type { RateEvidence, RateInput, RateLine } from './types.ts';

/** Bump when a change to the rater would rate the same inputs differently: it is part of the rating hash. */
export const RATER_VERSION = 1;

/** Late usage of an earlier statement, billed on this one (S1 section 3). Words come from copy at render time. */
export interface StatementAdjustment {
  amountMinor: number;
  plan?: PlanId;
  addonId?: string;
  meter?: BilledMeterId;
  /** The statement it corrects, and the revision the difference was taken against. */
  sourceId: string;
  sourceRevision: number;
}

export interface AdjustmentLine extends StatementAdjustment {
  kind: 'adjustment';
  timing: 'arrears';
}

export type StatementLine = RateLine | AdjustmentLine;

export interface StatementResult {
  lines: StatementLine[];
  /** Every line but the credits, `credit_carry` included. */
  subtotalMinor: number;
  /** The credit lines: zero or negative. */
  creditsMinor: number;
  /** `subtotalMinor + creditsMinor`, never below zero. */
  total: number;
  evidence: RateEvidence;
}

// Compile-time: the stored line kinds are the rater's plus `adjustment`.
type KindsMatch = StatementLineKind extends RateLine['kind'] | 'adjustment'
  ? RateLine['kind'] | 'adjustment' extends StatementLineKind
    ? true
    : never
  : never;
export const LINE_KINDS_MATCH: KindsMatch = true;

const checkOpening = (opening: RateInput): void => {
  if (opening.changes?.length) throw new RangeError('the opening period has no plan changes');
  if (opening.eventPasses?.length) throw new RangeError('the opening period has no event passes');
  if (opening.credits?.length) throw new RangeError('credits apply once, on the closing period');
  if (opening.addons?.some((a) => a.fromDay !== undefined || a.plan !== undefined)) {
    throw new RangeError('opening add-ons are held from the period start');
  }
};

/**
 * The statement for period M: M's arrears (`closing`), M+1's advance fees (`opening`) and the adjustments,
 * with credits applied once over the whole (D10), oldest first, and never below zero. `closing.at` must be fixed
 * by the caller (the period end), so the same rows rate the same way twice.
 */
export const rateStatement = (
  closing: RateInput,
  opening: RateInput,
  adjustments: readonly StatementAdjustment[] = [],
): StatementResult => {
  checkOpening(opening);
  const arrears = rateCore(closing);
  const advance = rateCore(opening).lines.filter((l) => l.timing === 'advance');
  const adjust: AdjustmentLine[] = adjustments.map((a) => {
    if (!Number.isSafeInteger(a.amountMinor)) throw new RangeError('adjustment');
    return { ...a, kind: 'adjustment', timing: 'arrears' };
  });
  const body: StatementLine[] = [
    ...arrears.lines.filter((l) => l.timing === 'arrears'),
    ...advance,
    ...adjust,
  ];
  const r = withCredits<StatementLine>(closing, body, arrears.evidence);
  const creditsMinor = sumMinor(r.lines.filter((l) => l.kind === 'credit'));
  return {
    lines: r.lines,
    subtotalMinor: r.total - creditsMinor,
    creditsMinor,
    total: r.total,
    evidence: r.evidence,
  };
};
