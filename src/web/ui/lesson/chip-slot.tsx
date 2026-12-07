import { type ComponentType, createContext, useContext } from 'react';

/** The Rehearsal chip, supplied by the admin shell so PageHeader (shared with the Workbench) imports none of it. */
export const ChipSlotContext = createContext<ComponentType | null>(null);

export function ChipSlot() {
  const Chip = useContext(ChipSlotContext);
  return Chip ? <Chip /> : null;
}
