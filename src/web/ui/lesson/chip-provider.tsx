import type { ReactNode } from 'react';
import { ChipSlotContext } from './chip-slot.tsx';
import { RehearsalChip } from './rehearsal-chip.tsx';

/** The admin shell's side of the chip slot. */
export function ChipProvider({ children }: { children: ReactNode }) {
  return <ChipSlotContext.Provider value={RehearsalChip}>{children}</ChipSlotContext.Provider>;
}
