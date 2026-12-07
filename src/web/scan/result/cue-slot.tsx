import { createContext, useContext } from 'react';

/** `null` outside a sheet; inside, the element above the sheet's top edge that the cue portals into. */
export const CueSlotContext = createContext<{ el: HTMLElement | null } | null>(null);

export const useCueSlot = () => useContext(CueSlotContext);
