import { StatusPill } from '@/web/ui/index.ts';
import { KIOSK_CHIP, type KioskChipKey } from './kiosk-state.ts';

export function KioskStatusPill({ state }: { state: KioskChipKey }) {
  const chip = KIOSK_CHIP[state];
  return (
    <StatusPill status={state} tone={chip.tone}>
      {chip.label}
    </StatusPill>
  );
}
