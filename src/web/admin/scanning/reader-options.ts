import { firstPlan } from '@/web/ui/included-gate.tsx';
import type { SelectOption } from '@/web/ui/select.tsx';
import { useEntitled } from './plan-gate.ts';

/** The org's plan sells built-in NFC at `basic` or above. */
export function nfcReaderOption(
  entitled: boolean,
  label = 'NFC',
  plan = firstPlan('nfc', 'basic'),
): SelectOption {
  if (entitled || !plan) return { value: 'nfc', label };
  return {
    value: 'nfc',
    label: `${label}, included from ${plan.name}`,
    disabled: true,
    title: `Included from ${plan.name}`,
  };
}

/** The Reader select's NFC option for `orgId`: choosable with the plan, shown with its plan without. */
export function useNfcReaderOption(orgId: string | undefined, label?: string): SelectOption {
  return nfcReaderOption(useEntitled(orgId, 'nfc', 'basic'), label);
}
