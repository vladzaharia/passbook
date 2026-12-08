import { createContext } from 'react';
import { type IdleClock, realClock } from './clock.ts';

/** One screen's door: when the last scan came, on the screen's own clock. */
export interface SeatDoor {
  clock: IdleClock;
  lastScanAt: number | null;
  /** Whether the beat played for the scan at `lastScanAt`. */
  lastDue: boolean;
}

export const newSeatDoor = (clock: IdleClock = realClock): SeatDoor => ({
  clock,
  lastScanAt: null,
  lastDue: false,
});

/** Provided by `MarqueeScreen`; a seat outside one gets a door of its own. */
export const SeatDoorContext = createContext<SeatDoor | null>(null);
