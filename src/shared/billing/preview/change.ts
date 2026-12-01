import type { BilledMeterId, PlanId } from '../../catalog/types.ts';
import { rateMonth } from '../rate/rate-month.ts';
import type { HeldAddonLine, PlanChange, RateInput, RateLine } from '../rate/types.ts';
import { holdEnd } from './hold.ts';

export type ChangePreview = {
  /** The month as the rater bills it after the change. */
  lines: RateLine[];
  totalMinor: number;
  /** Against the month as it stands. */
  deltaMinor: number;
  /** The price difference for the remaining days (a chosen upgrade); 0 otherwise. */
  prorationMinor: number;
  /** The add-ons the new plan includes, with what comes back. */
  ends: { addonId: string; creditMinor: number }[];
  allowances: { meter: BilledMeterId; from: number | null; to: number | null }[];
  /** Local date the hold ends; null when the change sets none. */
  holdEnds: string | null;
  overLimit: { key: string; count: number; limit: number }[];
};

export interface ChangeOpts {
  /** When the change is made, ms; the hold runs from it. */
  at: number;
  zone: string;
  /** Live counts by entitlement key, against `limits` on the new plan (null is no limit). */
  counts?: Readonly<Record<string, number>>;
  limits?: Readonly<Record<string, number | null>>;
}

/** An upgrade or AutoUp move, or a downgrade to the next period on `to` with the holdings that map there. */
export type PreviewedChange =
  | PlanChange
  | { kind: 'downgrade'; to: PlanId; addons: readonly HeldAddonLine[] };

const afterInput = (input: RateInput, ch: PreviewedChange): RateInput => {
  // Held lines carry the plan they were bought on, or the rater throws.
  const held = (input.addons ?? []).map((h) => ({ ...h, plan: h.plan ?? input.plan }));
  if (ch.kind === 'downgrade') {
    return {
      ...input,
      plan: ch.to,
      changes: undefined,
      addons: ch.addons.map((h) => ({ ...h, plan: ch.to })),
      term: undefined,
    };
  }
  return { ...input, addons: held, changes: [...(input.changes ?? []), ch] };
};

/** Every figure comes from `rateMonth` on the month before and after; limits and the hold are the caller's facts. */
export const previewChange = (
  input: RateInput,
  change: PreviewedChange,
  opts: ChangeOpts,
): ChangePreview => {
  const before = rateMonth({
    ...input,
    addons: (input.addons ?? []).map((h) => ({ ...h, plan: h.plan ?? input.plan })),
  });
  const next = afterInput(input, change);
  const after = rateMonth(next);
  const sum = (kind: RateLine['kind']) =>
    after.lines.filter((l) => l.kind === kind).reduce((n, l) => n + l.amountMinor, 0);
  const limits = opts.limits ?? {};
  const overLimit = Object.entries(opts.counts ?? {}).flatMap(([key, count]) => {
    const limit = limits[key];
    return typeof limit === 'number' && count > limit ? [{ key, count, limit }] : [];
  });
  return {
    lines: after.lines,
    totalMinor: after.total,
    deltaMinor: after.total - before.total,
    prorationMinor: sum('proration'),
    ends: after.lines.flatMap((l) =>
      l.kind === 'addon_included' && l.addonId
        ? [{ addonId: l.addonId, creditMinor: -l.amountMinor }]
        : [],
    ),
    allowances: after.evidence.meters.map((m, i) => ({
      meter: m.meter,
      from: before.evidence.meters[i]?.included ?? null,
      to: m.included,
    })),
    holdEnds:
      change.kind === 'upgrade'
        ? holdEnd(opts.at, opts.zone, input.catalog.terms.hold.months)
        : null,
    overLimit,
  };
};
