import type { PlanId } from '../../catalog/types.ts';
import { autoUpCheck } from '../rate/auto-up.ts';
import { rateMonth } from '../rate/rate-month.ts';
import { pathOf } from '../rate/terms.ts';
import type { HeldAddonLine, RateInput, RateLine } from '../rate/types.ts';

export type NudgeAction = 'turn_on_autoup' | 'upgrade';

export interface PlanNudge {
  plan: PlanId;
  /** `extras`: the own extras alone pass the gap; `addons`: it takes the add-ons the next plan includes. */
  reason: 'extras' | 'addons';
  /** What the next plan saves on this month's usage and add-ons. */
  savesMinor: number;
  actions: NudgeAction[];
}

/**
 * The next plan when it costs less than the own plan on the same usage and add-ons (12-autoup.md add-on saving).
 * Null while AutoUp is on (its progress shows instead), on the top plan, on an overlay and on a tie.
 * Reads the rater's trigger; it never rates the month again.
 */
export const planNudge = (input: RateInput, opts: { autoUpOn: boolean }): PlanNudge | null => {
  if (opts.autoUpOn || input.overlay) return null;
  const plan = pathOf(input).at(-1) ?? input.plan;
  const au = input.catalog.switches.autoUp;
  const offered = au.on && au.plans.includes(plan);
  // The nudge is offered whether or not AutoUp is, so ask the trigger as if it were.
  const asked = {
    ...input.catalog,
    switches: { ...input.catalog.switches, autoUp: { ...au, on: true, plans: [plan] } },
  };
  const check = autoUpCheck({ ...input, catalog: asked });
  if (!check.to) return null;
  const savesMinor = check.diffMinor - check.effectiveGapMinor;
  if (savesMinor <= 0) return null;
  return {
    plan: check.to,
    reason: check.diffMinor > check.gapMinor ? 'extras' : 'addons',
    savesMinor,
    actions: offered ? ['turn_on_autoup', 'upgrade'] : ['upgrade'],
  };
};

export interface PurchasePreview {
  lines: RateLine[];
  totalMinor: number;
  /** AutoUp off: the next plan costs less with the add-on in the month. */
  nudge: PlanNudge | null;
  /** AutoUp on and the add-on tips the trigger: the purchase becomes the move (rule 12). */
  autoUpInstead: { plan: PlanId; gapMinor: number } | null;
}

/** C8's preview: the month with the add-on bought on `day`, then rule 12. */
export const previewPurchase = (
  input: RateInput,
  buy: readonly HeldAddonLine[],
  opts: { autoUpOn: boolean },
): PurchasePreview => {
  const on = pathOf(input).at(-1) ?? input.plan;
  const held = (input.addons ?? []).map((h) => ({ ...h, plan: h.plan ?? input.plan }));
  const month: RateInput = {
    ...input,
    addons: [...held, ...buy.map((h) => ({ ...h, plan: h.plan ?? on }))],
  };
  const rated = rateMonth(month);
  const au = input.catalog.switches.autoUp;
  const was = autoUpCheck(input);
  const now = autoUpCheck(month);
  const tipped =
    opts.autoUpOn && au.on && au.plans.includes(on) && now.fires && !was.fires && now.to !== null;
  return {
    lines: rated.lines,
    totalMinor: rated.total,
    nudge: planNudge(month, opts),
    autoUpInstead: tipped && now.to ? { plan: now.to, gapMinor: now.gapMinor } : null,
  };
};
