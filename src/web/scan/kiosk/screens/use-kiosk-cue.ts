import { useEffect } from 'react';
import { sound } from '../../sound/player.ts';
import type { KioskState } from '../types.ts';

/** The station's Sound setting as the kiosk config carries it; absent is off. The device's saved flag never turns it on. */
export const stationSoundOf = (config: KioskState['config']): boolean =>
  Boolean(config && (config as { sound?: boolean }).sound === true);

/**
 * Lobby's verdict cue: one ok chirp per new check-in or check-out, like a Screen (`use-screen-cue.ts`).
 * Silent unless the station setting is on; the device's Sound flag can then mute it. Sound never waits on the verdict.
 */
export function useKioskCue(state: KioskState): void {
  const scr = state.screen;
  const view = scr.s === 'view' ? scr.view : null;
  const station = stationSoundOf(state.config);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new view object is a new verdict; a re-render with the same one is not.
  useEffect(() => {
    if (!station || !view || (view.screen !== 'welcome' && view.screen !== 'goodbye')) return;
    sound.play('ok', { screen: true });
  }, [view]);
}
