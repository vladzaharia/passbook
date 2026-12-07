import { describe, expect, it } from 'vitest';
import {
  BRIGHTNESS_DEFAULTS,
  BrightnessSettingsReadSchema,
  BrightnessSettingsSchema,
  MAX_SLEEP_WINDOWS,
} from './screen-brightness.ts';

const ok = (value: unknown) => BrightnessSettingsSchema.safeParse(value).success;
const window = { days: [5, 6], from: '22:00', to: '06:00' };

describe('BrightnessSettingsSchema', () => {
  it('is all optional, and takes a full object', () => {
    expect(ok({})).toBe(true);
    expect(
      ok({ mode: 'fixed', ready: 90, idle: 30, fixed: 60, idleAfterMin: 15, sleep: [window] }),
    ).toBe(true);
  });

  it('bounds each level to a whole 5..100 percent', () => {
    const base = { ready: 100, idle: 5 };
    for (const key of ['ready', 'idle', 'fixed']) {
      for (const good of [5, 100]) {
        const value = key === 'ready' ? { ready: good, idle: 5 } : { ...base, [key]: good };
        expect(ok(value), `${key} ${good}`).toBe(true);
      }
      for (const bad of [4, 101, 0, -5, 50.5, '50']) {
        expect(ok({ ...base, [key]: bad }), `${key} ${bad}`).toBe(false);
      }
    }
  });

  it('bounds idleAfterMin to a whole 1..120', () => {
    for (const good of [1, 10, 120]) expect(ok({ idleAfterMin: good })).toBe(true);
    for (const bad of [0, 121, 2.5]) expect(ok({ idleAfterMin: bad })).toBe(false);
  });

  it('takes the three modes and refuses another', () => {
    for (const mode of ['auto', 'fixed', 'system']) expect(ok({ mode })).toBe(true);
    expect(ok({ mode: 'dark' })).toBe(false);
  });

  it('refuses idle above ready, against the default when one side is absent', () => {
    expect(ok({ ready: 50, idle: 50 })).toBe(true);
    expect(ok({ ready: 50, idle: 51 })).toBe(false);
    expect(ok({ ready: 20 })).toBe(false); // default idle 35 would exceed it
    expect(ok({ ready: BRIGHTNESS_DEFAULTS.idle })).toBe(true);
    expect(ok({ idle: 90 })).toBe(false); // default ready 80
    expect(ok({ idle: 80 })).toBe(true);
  });

  it('checks sleep windows: days, times, and a start that differs from the end', () => {
    expect(ok({ sleep: [window] })).toBe(true);
    expect(ok({ sleep: [{ days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '23:59' }] })).toBe(true);
    expect(ok({ sleep: [{ ...window, days: [] }] })).toBe(false);
    expect(ok({ sleep: [{ ...window, days: [0] }] })).toBe(false);
    expect(ok({ sleep: [{ ...window, days: [8] }] })).toBe(false);
    expect(ok({ sleep: [{ ...window, days: [5, 5] }] })).toBe(false);
    for (const time of ['24:00', '9:00', '22:60', '22', 'late']) {
      expect(ok({ sleep: [{ ...window, from: time }] }), time).toBe(false);
      expect(ok({ sleep: [{ ...window, to: time }] }), time).toBe(false);
    }
    expect(ok({ sleep: [{ ...window, to: '22:00' }] })).toBe(false);
    expect(ok({ sleep: [{ ...window, extra: 1 }] })).toBe(false);
  });

  it('allows at most seven windows', () => {
    expect(ok({ sleep: Array(MAX_SLEEP_WINDOWS).fill(window) })).toBe(true);
    expect(ok({ sleep: Array(MAX_SLEEP_WINDOWS + 1).fill(window) })).toBe(false);
  });

  it('refuses an unknown key on a write', () => {
    expect(ok({ level: 50 })).toBe(false);
  });
});

describe('BrightnessSettingsReadSchema', () => {
  it('drops a bad field and keeps the rest', () => {
    expect(
      BrightnessSettingsReadSchema.parse({
        mode: 'neon',
        ready: 60,
        idle: 2,
        fixed: 'x',
        extra: 1,
      }),
    ).toEqual({ ready: 60 });
  });

  it('keeps a stored row whose idle is above ready, for the resolver to clamp', () => {
    expect(BrightnessSettingsReadSchema.parse({ ready: 30, idle: 90 })).toEqual({
      ready: 30,
      idle: 90,
    });
  });

  it('drops a bad sleep window and keeps the good ones', () => {
    const parsed = BrightnessSettingsReadSchema.parse({
      sleep: [window, { days: [9], from: '22:00', to: '06:00' }, 'x', null],
    });
    expect(parsed.sleep).toEqual([window]);
    expect(BrightnessSettingsReadSchema.parse({ sleep: 'always' })).toEqual({});
  });

  it('reads an empty or foreign object as all absent', () => {
    expect(BrightnessSettingsReadSchema.parse({})).toEqual({});
  });
});
