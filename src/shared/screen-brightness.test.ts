import { describe, expect, it } from 'vitest';
import { BRIGHTNESS_MIN, NativeShellOpSchema } from './contracts/native-shell.ts';
import type { BrightnessSettings } from './contracts/screen-brightness.ts';
import { DEVICE_TYPES } from './scan-roles.ts';
import {
  androidWindowLevel,
  BRIGHTNESS_FLOOR,
  BRIGHTNESS_POWER_CAP,
  BRIGHTNESS_RAMP_MS,
  BRIGHTNESS_STATES,
  type BrightnessPower,
  type BrightnessState,
  brightnessNegotiated,
  brightnessOp,
  canSetBrightness,
  inSleepWindow,
  resolveBrightness,
  resolveBrightnessFor,
} from './screen-brightness.ts';

const LA = 'America/Los_Angeles';
/** A Saturday noon in Los Angeles: no sleep window is open unless a test opens one. */
const NOON = Date.parse('2026-12-05T20:00:00Z');
const at = (state: BrightnessState, now = NOON, zone = LA) => ({ state, now, zone });
const level = (
  state: BrightnessState,
  settings?: BrightnessSettings,
  power?: BrightnessPower | null,
  now = NOON,
) => resolveBrightness(at(state, now), settings, power).level;

describe('resolveBrightness: auto mode', () => {
  it('uses the defaults when settings are absent, null or empty', () => {
    for (const settings of [undefined, null, {}]) {
      const got = (state: BrightnessState) => resolveBrightness(at(state), settings).level;
      expect(got('verdict')).toBe(1);
      expect(got('active')).toBe(0.8);
      expect(got('offline')).toBe(0.8);
      expect(got('ready')).toBe(0.8);
      expect(got('idle')).toBe(0.35);
      expect(got('paused')).toBe(0.35);
      expect(got('sleep')).toBe(BRIGHTNESS_FLOOR);
    }
  });

  it('follows the ready and idle settings', () => {
    const settings = { ready: 60, idle: 20 };
    expect(level('ready', settings)).toBe(0.6);
    expect(level('active', settings)).toBe(0.6);
    expect(level('offline', settings)).toBe(0.6);
    expect(level('idle', settings)).toBe(0.2);
    expect(level('paused', settings)).toBe(0.2);
    expect(level('verdict', settings)).toBe(1);
  });

  it('ramps each state by the table and never ramps a verdict', () => {
    for (const state of BRIGHTNESS_STATES) {
      expect(resolveBrightness(at(state), {}).rampMs).toBe(BRIGHTNESS_RAMP_MS[state]);
    }
    expect(BRIGHTNESS_RAMP_MS.verdict).toBe(0);
    expect(BRIGHTNESS_RAMP_MS.active).toBe(0);
    expect(BRIGHTNESS_RAMP_MS.offline).toBe(300);
    expect(BRIGHTNESS_RAMP_MS.sleep).toBe(3000);
  });

  it('clamps an out-of-range level to the floor and to full', () => {
    expect(level('ready', { ready: 1 })).toBe(BRIGHTNESS_FLOOR);
    expect(level('ready', { ready: 0 })).toBe(BRIGHTNESS_FLOOR);
    expect(level('ready', { ready: 250 })).toBe(1);
    expect(level('ready', { ready: 5, idle: 5 })).toBe(0.05);
    expect(level('ready', { ready: 100 })).toBe(1);
  });

  it('never lets idle exceed ready when a stored row breaks the order', () => {
    expect(level('idle', { ready: 30, idle: 90 })).toBe(0.3);
  });
});

describe('resolveBrightness: fixed and system modes', () => {
  it('holds one level for every state but sleep, verdicts included', () => {
    for (const state of BRIGHTNESS_STATES.filter((s) => s !== 'sleep')) {
      expect(level(state, { mode: 'fixed', fixed: 55 }), state).toBe(0.55);
    }
    expect(level('verdict', { mode: 'fixed' })).toBe(0.7);
  });

  it('still sleeps in a sleep window when fixed', () => {
    const settings: BrightnessSettings = {
      mode: 'fixed',
      sleep: [{ days: [6], from: '12:00', to: '13:00' }],
    };
    expect(level('idle', settings)).toBe(BRIGHTNESS_FLOOR);
    expect(level('ready', settings)).toBe(0.7);
  });

  it('asks for nothing in system mode, in every state, whatever the power', () => {
    const power = { thermalState: 'off', charging: false, pct: 1 } as const;
    for (const state of BRIGHTNESS_STATES) {
      expect(resolveBrightness(at(state), { mode: 'system' }, power)).toEqual({
        level: null,
        rampMs: 0,
        state,
      });
    }
  });
});

describe('resolveBrightness: power caps', () => {
  const hot = { thermalState: 'slow' } as const;
  const low = { charging: false, pct: 19 } as const;

  it.each([
    ['slow', hot],
    ['off', { thermalState: 'off' }],
    ['low battery off mains', low],
  ] as const)('caps every state at 0.6 on %s', (_name, power) => {
    for (const state of BRIGHTNESS_STATES.filter((s) => s !== 'sleep')) {
      expect(level(state, {}, power)).toBeLessThanOrEqual(BRIGHTNESS_POWER_CAP);
    }
    expect(level('verdict', {}, power)).toBe(BRIGHTNESS_POWER_CAP);
    expect(level('ready', {}, power)).toBe(BRIGHTNESS_POWER_CAP);
  });

  it('caps fixed mode too, and leaves lower levels and the sleep floor alone', () => {
    expect(level('verdict', { mode: 'fixed', fixed: 90 }, hot)).toBe(BRIGHTNESS_POWER_CAP);
    expect(level('idle', {}, hot)).toBe(0.35);
    expect(level('sleep', {}, hot)).toBe(BRIGHTNESS_FLOOR);
  });

  it('does not cap on a cool device, on mains, or at exactly 20 percent', () => {
    for (const power of [
      { thermalState: 'nominal' },
      { charging: true, pct: 3 },
      { charging: false, pct: 20 },
    ] as const) {
      expect(level('verdict', {}, power)).toBe(1);
    }
  });

  it('treats missing power information as unknown, never as empty', () => {
    for (const power of [
      undefined,
      null,
      {},
      { pct: 5 },
      { charging: false },
      { thermalState: undefined },
    ]) {
      expect(level('verdict', {}, power)).toBe(1);
    }
  });
});

describe('every state x mode x cap', () => {
  const states = BRIGHTNESS_STATES;
  const modes = ['auto', 'fixed', 'system'] as const;
  const caps = [undefined, { thermalState: 'slow' }, { charging: false, pct: 5 }] as const;
  it('stays inside 0.05..1, or null in system mode, and below the cap when capped', () => {
    for (const state of states) {
      for (const mode of modes) {
        for (const power of caps) {
          const got = resolveBrightness(at(state), { mode }, power);
          const name = `${state} ${mode} ${JSON.stringify(power)}`;
          if (mode === 'system') {
            expect(got.level, name).toBeNull();
            continue;
          }
          expect(got.level, name).toBeGreaterThanOrEqual(BRIGHTNESS_FLOOR);
          expect(got.level, name).toBeLessThanOrEqual(power ? BRIGHTNESS_POWER_CAP : 1);
          expect(got.rampMs, name).toBe(BRIGHTNESS_RAMP_MS[state]);
        }
      }
    }
  });
});

describe('sleep windows', () => {
  // Friday 2026-12-04 22:00 to Saturday 06:00 on the org's clock.
  const night: BrightnessSettings = { sleep: [{ days: [5], from: '22:00', to: '06:00' }] };
  const la = (iso: string) => Date.parse(`${iso}-08:00`);
  const sleeping = (iso: string, settings = night, zone = LA) =>
    resolveBrightness({ state: 'idle', now: la(iso), zone }, settings).state === 'sleep';

  it('crosses midnight in a zone that is not UTC', () => {
    // 22:30 Friday in Los Angeles is already Saturday in UTC.
    expect(la('2026-12-04T22:30:00')).toBeGreaterThan(Date.parse('2026-12-05T00:00:00Z'));
    expect(sleeping('2026-12-04T21:59:00')).toBe(false);
    expect(sleeping('2026-12-04T22:00:00')).toBe(true);
    expect(sleeping('2026-12-04T23:59:00')).toBe(true);
    expect(sleeping('2026-12-05T00:00:00')).toBe(true);
    expect(sleeping('2026-12-05T05:59:00')).toBe(true);
    expect(sleeping('2026-12-05T06:00:00')).toBe(false);
  });

  it('belongs to the day it starts on', () => {
    expect(sleeping('2026-12-05T23:00:00')).toBe(false);
    expect(sleeping('2026-12-04T03:00:00')).toBe(false);
  });

  it('reads the org zone, not UTC or the device', () => {
    // Same instant: 04:00 Saturday in Los Angeles is 21:00 Saturday in Tokyo, outside the window there.
    const now = la('2026-12-05T04:00:00');
    expect(resolveBrightness({ state: 'idle', now, zone: LA }, night).state).toBe('sleep');
    expect(resolveBrightness({ state: 'idle', now, zone: 'Asia/Tokyo' }, night).state).toBe('idle');
    // Friday 22:00 in Tokyo is Friday 05:00 in Los Angeles.
    expect(
      resolveBrightness(
        { state: 'idle', now: Date.parse('2026-12-04T22:30:00+09:00'), zone: 'Asia/Tokyo' },
        night,
      ).state,
    ).toBe('sleep');
  });

  it('handles a same-day window and several windows', () => {
    const day: BrightnessSettings = {
      sleep: [
        { days: [1, 2, 3, 4, 5], from: '01:00', to: '05:00' },
        { days: [6, 7], from: '02:00', to: '09:00' },
      ],
    };
    expect(sleeping('2026-12-04T04:59:00', day)).toBe(true); // Friday
    expect(sleeping('2026-12-04T05:00:00', day)).toBe(false);
    expect(sleeping('2026-12-05T08:00:00', day)).toBe(true); // Saturday
    expect(sleeping('2026-12-05T09:00:00', day)).toBe(false);
    expect(sleeping('2026-12-04T12:00:00', day)).toBe(false);
  });

  it('keeps the window right across a clock change', () => {
    // Saturday 2026-03-07 22:00 to Sunday 06:00; the clocks go forward at 02:00 on Sunday.
    const spring: BrightnessSettings = { sleep: [{ days: [6], from: '22:00', to: '06:00' }] };
    const state = (iso: string) =>
      resolveBrightness({ state: 'idle', now: Date.parse(iso), zone: LA }, spring).state;
    expect(state('2026-03-08T05:59:00-07:00')).toBe('sleep');
    expect(state('2026-03-08T06:00:00-07:00')).toBe('idle');
    expect(state('2026-03-07T22:00:00-08:00')).toBe('sleep');
  });

  it('falls back to the default zone for a zone that is not one', () => {
    expect(inSleepWindow(night.sleep, la('2026-12-05T01:00:00'), 'Not/AZone')).toBe(true);
  });

  it('puts only idle to sleep: a scan, a staff act, offline and paused keep their level', () => {
    const now = la('2026-12-05T01:00:00');
    for (const state of ['verdict', 'active', 'offline', 'ready', 'paused'] as const) {
      expect(resolveBrightness({ state, now, zone: LA }, night).state).toBe(state);
    }
    const slept = resolveBrightness({ state: 'idle', now, zone: LA }, night);
    expect(slept).toEqual({ level: BRIGHTNESS_FLOOR, rampMs: 3000, state: 'sleep' });
  });

  it('has no effect without windows', () => {
    expect(inSleepWindow(undefined, NOON, LA)).toBe(false);
    expect(inSleepWindow([], NOON, LA)).toBe(false);
  });
});

describe('who may set brightness', () => {
  const idle = at('ready');

  it('refuses a scanner and an operator, and unknown or missing types', () => {
    for (const type of ['scanner', 'operator', 'phone', 'scan', '', undefined, null, 5]) {
      expect(canSetBrightness(type), String(type)).toBe(false);
      expect(resolveBrightnessFor(type, idle, {}), String(type)).toBeNull();
    }
  });

  it('allows customer, monitor and kiosk only', () => {
    const allowed = DEVICE_TYPES.filter((type) => canSetBrightness(type));
    expect([...allowed].sort()).toEqual(['customer', 'kiosk', 'monitor']);
    for (const type of allowed) {
      expect(resolveBrightnessFor(type, idle, {})).toEqual(resolveBrightness(idle, {}));
    }
  });
});

describe('the op and its negotiation', () => {
  it('builds an op the contract accepts, with no rampMs for a verdict', () => {
    const verdict = brightnessOp(resolveBrightness(at('verdict'), {}), 'b1');
    expect(verdict).toEqual({ version: 2, op: 'brightness', id: 'b1', level: 1 });
    expect(NativeShellOpSchema.safeParse(verdict).success).toBe(true);
    const idle = brightnessOp(resolveBrightness(at('idle'), {}), 'b2');
    expect(idle.rampMs).toBe(1200);
    expect(NativeShellOpSchema.safeParse(idle).success).toBe(true);
    const system = brightnessOp(resolveBrightness(at('ready'), { mode: 'system' }), 'b3');
    expect(system.level).toBeNull();
    expect(NativeShellOpSchema.safeParse(system).success).toBe(true);
  });

  it('sends nothing unless both sides list the feature', () => {
    expect(brightnessNegotiated(['scanAck', 'brightness'], ['brightness'])).toBe(true);
    expect(brightnessNegotiated(['scanAck', 'brightness'], ['power', 'deviceMode'])).toBe(false);
    expect(brightnessNegotiated(['scanAck', 'brightness'], undefined)).toBe(false);
    expect(brightnessNegotiated(['scanAck'], ['brightness'])).toBe(false);
  });
});

describe('androidWindowLevel', () => {
  it('keeps the floor lit and the top at 1', () => {
    expect(androidWindowLevel(BRIGHTNESS_MIN)).toBe(BRIGHTNESS_MIN);
    expect(androidWindowLevel(1)).toBe(1);
    expect(androidWindowLevel(0.5)).toBeCloseTo(0.5 ** 2.2, 6);
  });
});
