import { useEffect } from 'react';
import { sound } from '../../sound/player.ts';
import type { KioskState } from '../types.ts';

/** Lobby's verdict cue: the ok chirp for a check-in or check-out, the reward chirp when a reward is ready. The saved Sound setting mutes both; sound never waits on the verdict. */
export function useKioskCue(state: KioskState): void {
  const scr = state.screen;
  const view = scr.s === 'view' ? scr.view : null;
  useEffect(() => {
    if (!view || (view.screen !== 'welcome' && view.screen !== 'goodbye')) return;
    if (view.reward?.ready) sound.play('reward');
    else sound.play('ok');
  }, [view]);
}
