import { describe, expect, it } from 'vitest';
import {
  ScannerSettingsPatchSchema,
  SessionDisplaySettingsSchema,
} from '../../../shared/contracts/scan-settings-patch.ts';
import { ScanDeviceOverridesWriteSchema } from '../../../shared/contracts/scanning-device-overrides-write.ts';
import {
  ScanDeviceOverridesSchema,
  ScanningSessionSettingsWriteSchema,
} from '../../../shared/contracts/scanning-sessions.ts';
import { UpdateScanningSessionSchema } from '../../../shared/contracts/scanning-sessions-lifecycle.ts';
import { resolveKey } from './customer-settings-resolve.ts';
import { applySettingsPatch, withOverrides } from './settings-patch.ts';

const SECURITY_KEYS = ['staffSignIn', 'hardLimit', 'letInAgain', 'offline', 'lookup', 'tags'];

describe('applySettingsPatch', () => {
  it('removes a Screen key set to null and keeps the rest', () => {
    const out = applySettingsPatch(
      { sound: true, appearance: 'dark', flow: 'in' },
      { sound: null, appearance: null },
    );
    expect(out).toEqual({ flow: 'in' });
  });

  it('removes customer keys one by one and merges the rest', () => {
    const out = applySettingsPatch(
      { display: { customer: { buddy: true, scenes: 'idle', brightness: 50 } } },
      { display: { customer: { buddy: null, brightness: 70 } } },
    );
    expect(out.display).toEqual({ customer: { scenes: 'idle', brightness: 70 } });
  });

  it('a session patch merges per key even without a null', () => {
    const out = applySettingsPatch(
      { display: { customer: { buddy: true, scenes: 'idle' } } },
      { display: { customer: { scenes: 'off' } } },
      true,
    );
    expect(out.display).toEqual({ customer: { buddy: true, scenes: 'off' } });
  });
});

describe('removal is typed and never reaches a door-security field', () => {
  it.each(SECURITY_KEYS)('the patch schemas reject null for %s', (key) => {
    expect(ScannerSettingsPatchSchema.safeParse({ [key]: null }).success).toBe(false);
    expect(UpdateScanningSessionSchema.safeParse({ settings: { [key]: null } }).success).toBe(
      false,
    );
  });

  it('accepts null on the Screen keys only', () => {
    expect(ScannerSettingsPatchSchema.safeParse({ sound: null, appearance: null }).success).toBe(
      true,
    );
    expect(
      UpdateScanningSessionSchema.safeParse({
        settings: { display: { customer: { buddy: null, scenes: null, brightness: null } } },
      }).success,
    ).toBe(true);
  });

  it('a device override cannot hold null, and omitting a key removes it', () => {
    expect(ScanDeviceOverridesWriteSchema.safeParse({ sound: null }).success).toBe(false);
    expect(ScanDeviceOverridesSchema.safeParse({ sound: true }).success).toBe(true);
    const parent = { lookup: false, sound: true };
    expect(withOverrides(parent, { lookup: true, sound: false })).toMatchObject({ sound: false });
    // Dropping the device's value falls back to the parent's: never looser than the parent.
    expect(withOverrides(parent, {})).toEqual(parent);
  });

  it('removing a device value cannot loosen a stricter parent (staffSignIn, hardLimit)', () => {
    const parent = { staffSignIn: true, hardLimit: true };
    // The device schema holds neither field, so no override can ever loosen them.
    expect(ScanDeviceOverridesWriteSchema.safeParse({ staffSignIn: false }).success).toBe(false);
    expect(ScanDeviceOverridesWriteSchema.safeParse({ hardLimit: false }).success).toBe(false);
    expect(withOverrides(parent, {})).toEqual(parent);
  });
});

describe('session write holds the Screen group', () => {
  it('accepts display.customer buddy, scenes and brightness, not routing', () => {
    const ok = SessionDisplaySettingsSchema.safeParse({
      customer: { buddy: false, scenes: 'idle', brightness: { mode: 'fixed', fixed: 60 } },
    });
    expect(ok.success).toBe(true);
    expect(SessionDisplaySettingsSchema.safeParse({ customer: { preset: 'split' } }).success).toBe(
      false,
    );
    expect(Object.keys(ScanningSessionSettingsWriteSchema.shape)).toContain('display');
  });

  it('the resolver reads the session level', () => {
    expect(resolveKey('buddy', ['org', 'session'], { org: {}, session: { buddy: false } })).toEqual(
      { value: false, source: 'session' },
    );
  });
});
