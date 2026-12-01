import type { BilledMeterId } from '@/shared/catalog/types.ts';
import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import { formatCount } from '@/web/lib/format.ts';

/** The entitlement key each billed meter allows. */
export const METER_KEY: Record<BilledMeterId, EntitlementKey> = {
  live_passes: 'passes.live',
  passes_issued: 'passes.issuedPerMonth',
  emails: 'email.perMonth',
};

/** A billed meter's entitlement key; undefined for any other meter. */
export const keyOfMeter = (meter: string): EntitlementKey | undefined =>
  (METER_KEY as Record<string, EntitlementKey | undefined>)[meter];

/**
 * The amount the subscription's terms include, by entitlement key, so a row that reads "No limit"
 * can say what the plan bills for. Nothing while the subscription is another plan than the org's.
 */
export function includedByKey(
  plan: OrgPlanDto | undefined,
): Partial<Record<EntitlementKey, number>> {
  const sub = plan?.subscription;
  if (!plan || !sub?.meters || sub.planId !== plan.preset) return {};
  const out: Partial<Record<EntitlementKey, number>> = {};
  for (const [meter, terms] of Object.entries(sub.meters)) {
    const key = keyOfMeter(meter);
    if (key && (terms.kind === 'blocks' || terms.kind === 'hard')) out[key] = terms.included;
  }
  return out;
}

export const includedText = (amount: number): string => `${formatCount(amount)} included`;
