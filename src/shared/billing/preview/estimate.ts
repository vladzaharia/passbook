import type { Catalog, PlanId } from '../../catalog/types.ts';
import { rateMonth } from '../rate/rate-month.ts';
import type { HeldAddonLine, RateLine, RateUsage } from '../rate/types.ts';
import { type PlanNudge, planNudge } from './nudge.ts';

export interface Estimate {
  lines: RateLine[];
  totalMinor: number;
  extrasMinor: number;
  nudge: PlanNudge | null;
}

/** A 30-day month on `plan` at `usage`: the marketing estimator and the guide. */
export const estimate = (
  catalog: Catalog,
  plan: PlanId,
  usage: RateUsage,
  opts: { addons?: readonly HeldAddonLine[]; discount?: boolean; capMinor?: number } = {},
): Estimate => {
  const input = {
    catalog,
    plan,
    interval: 'month' as const,
    days: 30,
    usage,
    addons: (opts.addons ?? []).map((h) => ({ ...h, plan: h.plan ?? plan })),
    discount: opts.discount,
    ...(opts.capMinor === undefined ? {} : { capMinor: opts.capMinor }),
  };
  const r = rateMonth(input);
  return {
    lines: r.lines,
    totalMinor: r.total,
    extrasMinor: r.evidence.extrasMinor,
    nudge: planNudge(input, { autoUpOn: false }),
  };
};
