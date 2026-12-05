import { type ChangePreview, previewChange } from '../../../shared/billing/preview/change.ts';
import { holdEnd } from '../../../shared/billing/preview/hold.ts';
import { rateMonth } from '../../../shared/billing/rate/rate-month.ts';
import { unusedTermMinor } from '../../../shared/billing/rate/terms.ts';
import { planOf } from '../../../shared/catalog/offers.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import type {
  PlanChangeInput,
  PlanChangePreviewDto,
} from '../../../shared/contracts/billing-plan-change.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  checkKeep,
  checkKnown,
  downgradeHoldings,
  type KeepLine,
  keepChoices,
  keepLines,
} from './plan-change-addons.ts';
import { type ChangeContext, dayOf, midnightAfter, nextChangeAt } from './plan-change-input.ts';
import { limitFacts, refuseOverLimit } from './plan-change-limits.ts';
import { openingTerm, termEndOf } from './statement-input.ts';

export interface Planned {
  kind: 'upgrade' | 'downgrade' | 'switch';
  /** Starts now, or waits for `at`. */
  immediate: boolean;
  at: number;
  to: PlanId;
  interval: 'month' | 'year';
  keep: KeepLine[];
  preview: PlanChangePreviewDto;
  endAddonIds: string[];
  holdUntil: number | null;
  termEndsAt: number | null;
}

/** The change as it would be applied: `preview` and `apply` both read it, so they cannot differ. */
export async function planFor(
  ctx: ServiceContext,
  c: ChangeContext,
  want: PlanChangeInput,
): Promise<Planned> {
  const cur = planOf(c.catalog, c.sub.plan_id as PlanId);
  const target = planOf(c.catalog, want.plan as PlanId);
  if (cur?.quoted)
    throw new ValidationError(
      'This contract changes through the platform team. Contact them to change it.',
      [],
      'PLAN_NOT_CHANGEABLE',
    );
  if (!target?.sellable || target.quoted || !target.billable || target.rank === null)
    throw new ValidationError('That plan is not available.', [], 'PLAN_NOT_AVAILABLE');
  if (!cur?.meters || cur.rank === null)
    throw new ValidationError('This plan changes through support.', [], 'PLAN_NOT_CHANGEABLE');
  if (c.sub.plan_id === want.plan && c.sub.interval === want.interval)
    throw new ConflictError('The organization is on this plan already.', 'PLAN_UNCHANGED');
  const to = want.plan as PlanId;
  const base = { to, interval: want.interval, zone: c.zone };
  const empty = { keep: [] as KeepLine[], endAddonIds: [] as string[], holdUntil: null };

  if (c.sub.plan_id === want.plan) {
    // The other interval, same plan: monthly to annual waits for the next period; annual to monthly is credited.
    const toYear = want.interval === 'year';
    const days = c.input.days;
    const before = rateMonth(c.input);
    const after = rateMonth({
      ...c.input,
      interval: want.interval,
      term: toYear ? { starts: true, days: 365, daysLeft: 365 } : undefined,
    });
    const annual = cur.annualMinor ?? 0;
    const term = c.input.term;
    const credit = !toYear && term ? unusedTermMinor(annual, term) : 0;
    void days;
    return {
      ...base,
      ...empty,
      kind: 'switch',
      immediate: !toYear,
      at: toYear ? nextChangeAt(c) : c.now,
      termEndsAt: toYear ? midnightAfter(holdEnd(nextChangeAt(c), c.zone, 12), 0, c.zone) : null,
      preview: dto(
        c,
        'switch',
        want,
        toYear ? nextChangeAt(c) : c.now,
        {
          lines: after.lines,
          totalMinor: after.total,
          deltaMinor: after.total - before.total,
          prorationMinor: 0,
          ends: [],
          allowances: [],
          holdEnds: null,
          overLimit: [],
        },
        [],
        credit,
      ),
    };
  }

  if (target.rank > cur.rank) {
    const p = previewChange(
      c.input,
      { kind: 'upgrade', to, day: c.day },
      { at: c.now, zone: c.zone },
    );
    const hold = p.holdEnds;
    return {
      ...base,
      kind: 'upgrade',
      immediate: true,
      at: c.now,
      keep: [],
      endAddonIds: p.ends.map((e) => e.addonId),
      holdUntil: hold ? midnightAfter(hold, 0, c.zone) : null,
      termEndsAt: want.interval === 'year' ? upgradeTermEnd(c) : null,
      preview: dto(c, 'upgrade', want, c.now, p, [], 0, annualFeeAt(c, to, want.interval)),
    };
  }

  const at = nextChangeAt(c);
  if (c.sub.hold_until !== null && at < c.sub.hold_until)
    throw new ConflictError(
      `A downgrade waits until ${dayOf(c.sub.hold_until, c.zone)}. Schedule it after that date.`,
      'PLAN_HOLD',
    );
  const ids = keepChoices(want);
  const keep = keepLines(c, to, ids);
  checkKnown(c, keep, ids);
  checkKeep(c, to, keep);
  const { counts, limits } = limitFacts(c, to, keep, c.catalog.addons);
  const p = previewChange(
    c.input,
    { kind: 'downgrade', to, addons: downgradeHoldings(c, to, keep) },
    { at: c.now, zone: c.zone, counts, limits },
  );
  await refuseOverLimit(ctx.env.DB, c, to, p.overLimit);
  return {
    ...base,
    kind: 'downgrade',
    immediate: false,
    at,
    keep,
    endAddonIds: [],
    holdUntil: null,
    termEndsAt: null,
    preview: dto(c, 'downgrade', want, at, p, keep, 0),
  };
}

/** An annual term already paid carries on; otherwise it ends twelve months after this period's end (S1 R11). */
function upgradeTermEnd(c: ChangeContext): number {
  const paid = c.sub.interval === 'year' ? termEndOf(c.sub, c.zone) : 0;
  return paid > c.period.startMs
    ? paid
    : midnightAfter(holdEnd(c.period.endMs, c.zone, 12), 0, c.zone);
}

/** What the next close bills for the annual term a monthly plan upgrades into: the opening's plan line, as the close rates it. */
function annualFeeAt(
  c: ChangeContext,
  to: PlanId,
  interval: PlanChangeInput['interval'],
): PlanChangePreviewDto['annualFee'] {
  if (interval !== 'year' || c.sub.interval !== 'month') return undefined;
  const p = {
    start_ms: c.period.startMs,
    end_ms: c.period.endMs,
    month: c.period.month,
    time_zone: c.zone,
  };
  const row = { ...c.sub, plan_id: to, interval, term_ends_at: upgradeTermEnd(c) };
  const fee = rateMonth({
    ...c.input,
    plan: to,
    interval,
    at: c.period.endMs,
    term: openingTerm(row, p, true),
  }).lines.find((l) => l.kind === 'plan' && l.timing === 'advance');
  return fee ? { amountMinor: fee.amountMinor, on: dayOf(c.period.endMs, c.zone) } : undefined;
}

function dto(
  c: ChangeContext,
  kind: PlanChangePreviewDto['kind'],
  want: PlanChangeInput,
  at: number,
  p: ChangePreview,
  keep: KeepLine[],
  annualCreditMinor: number,
  annualFee?: PlanChangePreviewDto['annualFee'],
): PlanChangePreviewDto {
  return {
    kind,
    plan: want.plan,
    interval: want.interval,
    effectiveAt: at,
    effectiveOn: dayOf(at, c.zone),
    timeZone: c.zone,
    lines: p.lines,
    totalMinor: p.totalMinor,
    deltaMinor: p.deltaMinor,
    prorationMinor: p.prorationMinor,
    ends: p.ends,
    keep,
    allowances: p.allowances,
    holdEnds: p.holdEnds,
    annualCreditMinor,
    ...(annualFee ? { annualFee } : {}),
  };
}
