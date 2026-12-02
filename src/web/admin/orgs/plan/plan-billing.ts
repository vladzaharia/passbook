import { PLAN_IDS } from '@/shared/catalog/types.ts';
import type { PresetOptionDto } from '@/shared/contracts/entitlement-admin.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { formatMoney } from '@/web/lib/format.ts';
import { type OverrideMap, resolved } from '../features/values.ts';

/** A published catalog plan, as far as billing needs it. */
export interface CatalogPrice {
  id: string;
  name: string;
  monthlyMinor: number | null;
  annualMinor: number | null;
  billable: boolean;
}

/** What a plan change does to billing. `none`: the org has no subscription, only features move. */
export type BillingEffect =
  | { kind: 'none' }
  | { kind: 'stops'; plan: string; interval: 'month' | 'year' }
  | { kind: 'moves'; plan: string; interval: 'month' | 'year'; priceMinor: number }
  | { kind: 'quote'; plan: string };

const PER = { month: 'month', year: 'year' } as const;

/**
 * The billing route sets catalog plans on an org that has a subscription; any other preset only moves the
 * feature set. The target's price for the current interval, else its price for the other one.
 */
export function billingEffect(
  plan: OrgPlanDto,
  catalog: readonly CatalogPrice[] | undefined,
  preset: string,
): BillingEffect | 'unknown' {
  const sub = plan.subscription;
  if (!sub || !(PLAN_IDS as readonly string[]).includes(preset)) return { kind: 'none' };
  const target = catalog?.find((p) => p.id === preset);
  if (!target) return 'unknown';
  if (!target.billable) return { kind: 'stops', plan: target.name, interval: sub.interval };
  const own = sub.interval === 'month' ? target.monthlyMinor : target.annualMinor;
  const other = sub.interval === 'month' ? target.annualMinor : target.monthlyMinor;
  if (own !== null)
    return { kind: 'moves', plan: target.name, interval: sub.interval, priceMinor: own };
  if (other !== null)
    return {
      kind: 'moves',
      plan: target.name,
      interval: sub.interval === 'month' ? 'year' : 'month',
      priceMinor: other,
    };
  return { kind: 'quote', plan: target.name };
}

/** The one line the confirm shows above the feature changes; null when billing does not move. */
export function billingLine(effect: BillingEffect | 'unknown'): string | null {
  if (effect === 'unknown' || effect.kind === 'none') return null;
  if (effect.kind === 'stops') return 'Billing stops.';
  if (effect.kind === 'quote') return `${effect.plan} is priced by quote. Send a quote first.`;
  return `Billing moves to ${effect.plan}, ${formatMoney(effect.priceMinor / 100, 'USD')}/${PER[effect.interval]}, from today.`;
}

/** What the feature write would refuse (the server's `assertFooterAllowed`): Admit One with its footer off. */
export function footerRefusal(target: PresetOptionDto, overrides: OverrideMap): string | null {
  if (target.preset !== 'starter') return null;
  if (resolved(target.values, overrides)['brand.mark'] !== 'none') return null;
  return `${target.label} keeps the PassBook footer. Remove the ${ENTITLEMENT_LABEL['brand.mark']} override first.`;
}
