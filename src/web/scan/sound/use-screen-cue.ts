import { useEffect } from 'react';
import { sound } from './player.ts';

const OK = new Set(['accepted', 'checkedOut']);

/**
 * A Screen's cue: one ok tone per new verdict, never a vibration. `stationSound` is the station's
 * own setting and is off unless the caller passes true; the device's saved preference never turns it on.
 */
export function useScreenCue(status: string, revision: number, stationSound = false): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is a new verdict, even with the same status.
  useEffect(() => {
    if (!stationSound || !OK.has(status)) return;
    sound.play('ok', { screen: true });
  }, [status, revision, stationSound]);
}
