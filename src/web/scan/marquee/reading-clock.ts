import { createContext, useEffect, useState } from 'react';

/** The screen's own clock for the read in progress. `now` is the seam a gallery frame freezes. */
export interface ReadingClock {
  since: number;
  offline: boolean;
  now: () => number;
}

export const ReadingClockContext = createContext<ReadingClock | null>(null);

/**
 * Stamps the screen's clock when a read is first seen, keyed by the read's id: a preset change or a layer
 * remount keeps it, a new read starts again, and leaving checking clears it. Never a server or staff-device time.
 */
export function useReadSince(checking: boolean, id: string | number): number | null {
  const [read, setRead] = useState<{ id: string | number; since: number } | null>(null);
  useEffect(() => {
    if (!checking) setRead(null);
    else setRead((prev) => (prev?.id === id ? prev : { id, since: Date.now() }));
  }, [checking, id]);
  return checking && read?.id === id ? read.since : null;
}
