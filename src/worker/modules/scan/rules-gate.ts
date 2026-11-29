// Saving a scanner checks the door features it newly uses (billing E6): a rule level above the plan's, or
// approvals without the plan. Test is waived (the grant opts in); Go live re-checks in live-features.ts. A
// feature a scanner already had is not checked again, so a downgraded org can still edit and keep it.
import { ENTITLEMENT_KEYS, type EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { entitled } from '../../platform/entitlements.ts';
import { type LiveNeed, liveNeeds } from './live-features.ts';

const SAVE_KEYS: readonly string[] = ['scanning.rules', 'scanning.approvals'];

const needsOf = (settings: unknown): LiveNeed[] =>
  liveNeeds('scan', settings).filter((n) => SAVE_KEYS.includes(n.key));

export function ruleSaveChecks(before: unknown, after: unknown): Check[] {
  const had = new Set(needsOf(before).map((n) => `${n.key}:${n.want ?? ''}`));
  return needsOf(after).flatMap((n) => {
    const key: EntitlementKey | undefined = ENTITLEMENT_KEYS.find((k) => k === n.key);
    if (key === undefined || had.has(`${n.key}:${n.want ?? ''}`)) return [];
    return [entitled(key, n.want, { testWaived: true })];
  });
}
