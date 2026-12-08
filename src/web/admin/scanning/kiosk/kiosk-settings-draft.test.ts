import { describe, expect, it } from 'vitest';
import { KioskDeviceSettingsSchema } from '@/shared/contracts/scan-kiosk.ts';
import { kioskDraft, kioskPatch, kioskProblems } from './kiosk-settings-draft.ts';
import { kioskSettingsFixture } from './test-fixtures.ts';

const settings = KioskDeviceSettingsSchema.parse(kioskSettingsFixture);

describe('kioskPatch', () => {
  it('sends nothing for an untouched form', () => {
    const base = kioskDraft(settings);
    expect(kioskPatch({ ...base }, base, settings)).toEqual({});
  });
  it('sends only the keys that changed', () => {
    const base = kioskDraft(settings);
    expect(kioskPatch({ ...base, unstaffedText: 'Back soon.' }, base, settings)).toEqual({
      help: { unstaffedText: 'Back soon.' },
    });
    expect(kioskPatch({ ...base, warnS: 20 }, base, settings)).toEqual({
      idle: { warnS: 20, resetS: 60 },
    });
    const entries = { ...base.entries, code: true };
    expect(kioskPatch({ ...base, entries }, base, settings)).toEqual({ entries });
    expect(kioskPatch({ ...base, sound: true }, base, settings)).toEqual({ sound: true });
  });
  it('sends the whole brightness object when one field changed', () => {
    const base = kioskDraft(settings);
    const brightness = { ...base.brightness, mode: 'fixed' as const, fixed: 55 };
    expect(kioskPatch({ ...base, brightness }, base, settings)).toEqual({
      brightness: { mode: 'fixed', ready: 80, idle: 35, fixed: 55, idleAfterMin: 10, sleep: [] },
    });
  });
  it('refuses an idle level above ready', () => {
    const base = kioskDraft(settings);
    const brightness = { ...base.brightness, idle: 90 };
    expect(kioskProblems({ ...base, brightness }).brightness).toBe(
      'Idle cannot be brighter than ready.',
    );
  });
});
