// Saving a scanner checks the door features it newly uses (billing E6): a rule level above the plan's,
// approvals, or the customer screen role. Test is waived (the grant opts in); Go live re-checks in live-features.ts. A
// feature a scanner already had is not checked again, so a downgraded org can still edit and keep it.
import { ENTITLEMENT_KEYS, type EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { entitled } from '../../platform/entitlements.ts';
import { type LiveNeed, liveNeeds } from './live-features.ts';

const SAVE_KEYS: readonly string[] = ['scanning.rules', 'scanning.approvals', 'scanning.display'];

const needsOf = (role: string, settings: unknown): LiveNeed[] =>
  liveNeeds(role, settings).filter((n) => SAVE_KEYS.includes(n.key));

/** `role` is the device role being saved; a patch never changes it, so it passes `scan`. */
export function ruleSaveChecks(before: unknown, after: unknown, role = 'scan'): Check[] {
  const had = new Set(needsOf('scan', before).map((n) => `${n.key}:${n.want ?? ''}`));
  return needsOf(role, after).flatMap((n) => {
    const key: EntitlementKey | undefined = ENTITLEMENT_KEYS.find((k) => k === n.key);
    if (key === undefined || had.has(`${n.key}:${n.want ?? ''}`)) return [];
    return [entitled(key, n.want, { testWaived: true })];
  });
}
