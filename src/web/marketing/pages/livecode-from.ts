import { LADDER } from '@/shared/catalog/types.ts';
import { presetValues } from '@/shared/contracts/entitlements.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { planFacts } from '@/shared/plan-facts.ts';

/** "Included from <first plan with LiveCode>", read from the plan values. */
export const liveCodeFrom = (): string => {
  const id = LADDER.find((p) => planFacts(presetValues(p)).liveCode !== 'none');
  return `Included from ${PRESET_LABEL[id ?? 'enterprise']}`;
};
