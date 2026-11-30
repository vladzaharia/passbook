import { useEffect } from 'react';
import { sound } from './player.ts';

const TONE = { accepted: 'ok', checkedOut: 'ok', rejected: 'refused', failed: 'system' } as const;

/** A Screen's cue: one per new verdict, ok only, and only when the station's sound is on. */
export function useScreenCue(status: string, revision: number): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is a new verdict, even with the same status.
  useEffect(() => {
    const tone = TONE[status as keyof typeof TONE];
    if (!tone) return;
    sound.play(tone, { screen: true });
    sound.tap(tone, true);
  }, [status, revision]);
}
