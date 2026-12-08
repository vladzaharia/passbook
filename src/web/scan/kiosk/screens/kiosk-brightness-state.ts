import { isOpen } from '../../../../passkit/template/access/hours.ts';
import { BRIGHTNESS_DEFAULTS } from '../../../../shared/contracts/screen-brightness.ts';
import {
  type BrightnessPower,
  type BrightnessState,
  type BrightnessTarget,
  resolveBrightnessFor,
} from '../../../../shared/screen-brightness.ts';
import { offlineDesk } from '../reduce.ts';
import type { KioskState } from '../types.ts';

const VERDICT_VIEWS = new Set(['welcome', 'goodbye', 'see_desk', 'locked']);

/** Where the Lobby stands for the backlight. `dwelled` is the idle dwell (`idleAfterMin`) elapsed on the home screen. */
export function brightnessStateOf(state: KioskState, dwelled: boolean): BrightnessState {
  const scr = state.screen;
  if (state.halt === 'paused') return 'paused';
  if (state.halt === 'closed' || state.halt === 'suspended') return 'idle';
  if (scr.s === 'opened') return 'verdict';
  if (scr.s === 'view') {
    if (scr.view.screen === 'paused') return 'paused';
    if (scr.view.screen === 'closed') return 'idle';
    return VERDICT_VIEWS.has(scr.view.screen) ? 'verdict' : 'active';
  }
  if (scr.s !== 'home') return 'active';
  if (offlineDesk(state) && !state.rosterQualifies) return 'offline';
  return dwelled ? 'idle' : 'ready';
}

/**
 * The target for the Lobby's backlight, or null when the config is not in yet. An org that set no sleep
 * hours sleeps outside the staffed hours (else the open hours); one that set them gets exactly those.
 */
export function kioskBrightnessTarget(
  state: KioskState,
  dwelled: boolean,
  power: BrightnessPower,
): BrightnessTarget | null {
  const cfg = state.config;
  if (!cfg) return null;
  let phase = brightnessStateOf(state, dwelled);
  const settings = cfg.brightness;
  if (phase === 'idle' && settings?.sleep === undefined) {
    const hours = cfg.staffedHours ?? cfg.hours;
    if (hours && !isOpen(hours, cfg.timeZone, state.now)) phase = 'sleep';
  }
  return resolveBrightnessFor(
    'kiosk',
    { state: phase, now: state.now, zone: cfg.timeZone },
    settings,
    power,
  );
}

/** The idle dwell in ms. */
export const brightnessDwellMs = (state: KioskState): number =>
  (state.config?.brightness?.idleAfterMin ?? BRIGHTNESS_DEFAULTS.idleAfterMin) * 60_000;
