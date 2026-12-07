import type { ThermalState } from './contracts/native-device-mode.ts';
import { DEVICE_MODE_PROFILES } from './contracts/native-device-policy.ts';
import { BRIGHTNESS_MIN, type NativeShellOp } from './contracts/native-shell.ts';
import {
  BRIGHTNESS_DEFAULTS,
  type BrightnessSettings,
  type BrightnessSettingsRead,
  type SleepWindow,
} from './contracts/screen-brightness.ts';
import { isDeviceType } from './scan-roles.ts';
import { addDays, localDate, zonedInstant } from './zoned.ts';

/**
 * What backlight level a screen device asks for (G15). Pure and generic: a Marquee customer screen
 * and a Lobby kiosk feed it the same states, and nothing here names either. No clock, ids or
 * randomness: the caller passes `now` and the org's zone. The page sends the result to the shell
 * (`brightness` op) or to its overlay; it never reads the system level back.
 *
 * Priority, highest first, is the order of `BRIGHTNESS_STATES`. Mode `auto` follows the table below,
 * mode `fixed` holds one level for every state but sleep, and mode `system` asks for nothing.
 *
 * The resolver never watches a clock for `idleAfterMin`: the caller applies it, passing `ready` before the
 * window ends and `idle` after. It takes one settings object; layering (org, session, device) belongs to
 * the unified-settings resolver, not here.
 */

/**
 * - `verdict`: a result is on screen (any tone). Full level, no ramp, sent in the paint's own tick.
 * - `active`: a guest is mid-flow or staff have the sheet open or are acting. `ready` level.
 * - `offline`: the screen says to see staff; it stays readable. `ready` level.
 * - `ready`: live idle, a scan within `idleAfterMin`. `ready` level.
 * - `idle`: nothing scanned for `idleAfterMin`. `idle` level, and sleep when a sleep window is open.
 * - `paused`: "Back soon". `idle` level.
 * - `sleep`: sleep hours, the floor. A caller may pass `idle` and let the windows decide.
 */
export const BRIGHTNESS_STATES = [
  'verdict',
  'active',
  'offline',
  'ready',
  'idle',
  'paused',
  'sleep',
] as const;
export type BrightnessState = (typeof BRIGHTNESS_STATES)[number];

/** Linear ramp time into each state, in ms. A verdict never ramps. */
export const BRIGHTNESS_RAMP_MS: Record<BrightnessState, number> = {
  verdict: 0,
  active: 0,
  offline: 300,
  ready: 600,
  idle: 1200,
  paused: 1200,
  sleep: 3000,
};

/** Sleep and the lowest request: the shell clamps to the same floor. */
export const BRIGHTNESS_FLOOR = BRIGHTNESS_MIN;
/** The most any state asks for when the device is hot or running down. */
export const BRIGHTNESS_POWER_CAP = 0.6;
/** Below this battery percent, off mains, the cap applies. */
export const BRIGHTNESS_LOW_BATTERY_PCT = 20;
/** The org zone when none is known or the one given is not a zone. */
const DEFAULT_ZONE = 'America/Los_Angeles';

/** The shell's `power` event, as the page holds it. Every field is absent when the shell cannot read it. */
export type BrightnessPower = {
  pct?: number;
  charging?: boolean;
  thermalState?: ThermalState;
};

export type BrightnessInput = {
  state: BrightnessState;
  /** Epoch ms. Used for sleep windows only. */
  now: number;
  /** IANA zone of the org; sleep windows read its wall clock. */
  zone: string;
};

export type BrightnessTarget = {
  /** 0.05..1, or `null` to leave the backlight to the system. */
  level: number | null;
  rampMs: number;
  /** The state the level is for: `idle` reads `sleep` while a sleep window is open. */
  state: BrightnessState;
};

const isoWeekday = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`).getUTCDay() || 7;

function localDateOrDefault(now: number, zone: string): { date: string; zone: string } {
  try {
    return { date: localDate(now, zone), zone };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { date: localDate(now, DEFAULT_ZONE), zone: DEFAULT_ZONE };
  }
}

/**
 * Whether `now` falls in a sleep window on the org's clock. A window belongs to the day it starts
 * on; `to` at or before `from` ends the next day. Instants come from `zonedInstant`, so a clock
 * change inside the window moves nothing by an hour.
 */
export function inSleepWindow(
  windows: readonly SleepWindow[] | undefined,
  now: number,
  zone: string,
): boolean {
  if (!windows?.length) return false;
  const { date: today, zone: at } = localDateOrDefault(now, zone);
  for (const date of [addDays(today, -1), today]) {
    const weekday = isoWeekday(date);
    for (const window of windows) {
      if (!window.days.includes(weekday)) continue;
      const start = zonedInstant(date, window.from, at);
      const end = zonedInstant(window.to > window.from ? date : addDays(date, 1), window.to, at);
      if (now >= start && now < end) return true;
    }
  }
  return false;
}

/** Hot, or off mains and low. Unknown readings never cap: an absent field is unknown, not 0. */
export function powerCapped(power: BrightnessPower | null | undefined): boolean {
  if (!power) return false;
  if (power.thermalState === 'slow' || power.thermalState === 'off') return true;
  return (
    power.charging === false && power.pct !== undefined && power.pct < BRIGHTNESS_LOW_BATTERY_PCT
  );
}

const clamp = (level: number) => Math.min(1, Math.max(BRIGHTNESS_FLOOR, level));

/**
 * The level and ramp for a state. `settings` is a write or a read blob; an absent or unreadable
 * field takes its default, and `idle` never exceeds `ready`. The power cap lowers every level
 * above it, verdicts included, and never raises the sleep floor.
 */
export function resolveBrightness(
  input: BrightnessInput,
  settings: BrightnessSettings | BrightnessSettingsRead | null | undefined,
  power?: BrightnessPower | null,
): BrightnessTarget {
  const mode = settings?.mode ?? BRIGHTNESS_DEFAULTS.mode;
  const state: BrightnessState =
    input.state === 'idle' && inSleepWindow(settings?.sleep, input.now, input.zone)
      ? 'sleep'
      : input.state;
  const ramp = BRIGHTNESS_RAMP_MS[state];
  if (mode === 'system') return { level: null, rampMs: 0, state };

  const pct = (value: number | undefined, fallback: number) => (value ?? fallback) / 100;
  const ready = pct(settings?.ready, BRIGHTNESS_DEFAULTS.ready);
  const idle = Math.min(pct(settings?.idle, BRIGHTNESS_DEFAULTS.idle), ready);
  let wanted: number;
  if (state === 'sleep') wanted = BRIGHTNESS_FLOOR;
  else if (mode === 'fixed') wanted = pct(settings?.fixed, BRIGHTNESS_DEFAULTS.fixed);
  else if (state === 'verdict') wanted = 1;
  else if (state === 'idle' || state === 'paused') wanted = idle;
  else wanted = ready;

  const level = powerCapped(power) ? Math.min(wanted, BRIGHTNESS_POWER_CAP) : wanted;
  return { level: clamp(level), rampMs: ramp, state };
}

/**
 * Whether this device type owns its backlight: the profile's `brightness` capability is `page`
 * (customer, monitor, kiosk). A scanner or operator, a staff or personal phone, never dims. A
 * missing or unknown type is refused.
 */
export function canSetBrightness(deviceType: unknown): boolean {
  return isDeviceType(deviceType) && DEVICE_MODE_PROFILES[deviceType].brightness === 'page';
}

/** `resolveBrightness`, or `null` (send nothing, not even a restore) for a device type that may not set its backlight. */
export function resolveBrightnessFor(
  deviceType: unknown,
  input: BrightnessInput,
  settings: BrightnessSettings | BrightnessSettingsRead | null | undefined,
  power?: BrightnessPower | null,
): BrightnessTarget | null {
  return canSetBrightness(deviceType) ? resolveBrightness(input, settings, power) : null;
}

/** The page sends the op only when both sides list the feature, so an older shell never sees it. */
export function brightnessNegotiated(
  pageFeatures: readonly string[],
  shellFeatures: readonly string[] | undefined,
): boolean {
  return pageFeatures.includes('brightness') && (shellFeatures?.includes('brightness') ?? false);
}

/** The op to send for a target. Absent `rampMs` means 0, so a verdict sends none. */
export function brightnessOp(
  target: Pick<BrightnessTarget, 'level' | 'rampMs'>,
  id: string,
): Extract<NativeShellOp, { op: 'brightness' }> {
  return {
    version: 2,
    op: 'brightness',
    id,
    level: target.level,
    ...(target.rampMs > 0 ? { rampMs: target.rampMs } : {}),
  };
}

/**
 * What the page does with a brightness reply. `UNSUPPORTED` (the device cannot) and `NOT_PERMITTED`
 * (the profile refuses; a background never does) switch the page to its overlay for good. Anything
 * else that is not `ok`, a `TIMEOUT`, a result cleared by a new ready or no reply at all, is
 * transient: keep the shell, try again on the next change of the target.
 */
export function latchesOverlay(result: { ok: boolean; code?: string } | null | undefined): boolean {
  return result?.ok === false && (result.code === 'UNSUPPORTED' || result.code === 'NOT_PERMITTED');
}

/**
 * Whether a `shellResult` for a pending op is taken. iOS lists no `shell` feature, so a brightness
 * result also counts when `brightness` is listed; every other op still needs `shell`.
 */
export function acceptsShellResult(features: ReadonlySet<string>, pendingOp: string): boolean {
  return features.has('shell') || (pendingOp === 'brightness' && features.has('brightness'));
}

/** The window level Android sets: perceptual curve, never below the floor (0.05 ** 2.2 would switch the panel off). */
export function androidWindowLevel(level: number): number {
  return Math.max(BRIGHTNESS_MIN, level ** 2.2);
}
