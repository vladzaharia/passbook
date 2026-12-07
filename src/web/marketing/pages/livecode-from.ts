import { LADDER } from '@/shared/catalog/types.ts';
import { presetValues } from '@/shared/contracts/entitlements.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { type PlanFacts, planFacts } from '@/shared/plan-facts.ts';

/** "Included from <first plan that has it>", read from the plan values; null when no plan does. */
export const includedFrom = (has: (f: PlanFacts) => boolean): string | null => {
  const id = LADDER.find((p) => has(planFacts(presetValues(p))));
  return id ? `Included from ${PRESET_LABEL[id]}` : null;
};

export const liveCodeFrom = (): string =>
  includedFrom((f) => f.liveCode !== 'none') ?? `Included from ${PRESET_LABEL.enterprise}`;
