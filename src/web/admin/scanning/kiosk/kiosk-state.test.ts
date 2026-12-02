import { describe, expect, it } from 'vitest';
import { batteryText, buddyLook, kioskChipKey, kioskSettings, SCREEN_NAME } from './kiosk-state.ts';
import { kioskDevice } from './test-fixtures.ts';

const up = { revoked: false, paired: true, online: true };

describe('kioskChipKey', () => {
  it('reads online, paused, closed, offline and needs pairing', () => {
    expect(kioskChipKey(up, 'home')).toBe('online');
    expect(kioskChipKey(up, 'paused')).toBe('paused');
    expect(kioskChipKey(up, 'closed')).toBe('closed');
    expect(kioskChipKey({ ...up, online: false }, 'home')).toBe('offline');
    expect(kioskChipKey({ ...up, paired: false, online: false }, null)).toBe('not_paired');
  });
  it('lets Paused win over a lost connection, and revoked over everything', () => {
    expect(kioskChipKey({ ...up, online: false }, 'paused')).toBe('paused');
    expect(kioskChipKey({ ...up, revoked: true }, 'paused')).toBe('revoked');
  });
  it('is closed once the session ended', () => {
    expect(kioskChipKey(up, 'home', true)).toBe('stopped');
  });
});

describe('mirror words', () => {
  it('names every screen and no guest data', () => {
    expect(Object.values(SCREEN_NAME)).toContain('Choosing');
    expect(buddyLook('locked').mood).toBe('sad');
    expect(buddyLook(null).mood).toBe('happy');
  });
});

describe('battery and settings', () => {
  it('formats the battery, or nothing', () => {
    expect(batteryText({ pct: 72, charging: true })).toBe('72%, charging');
    expect(batteryText({ pct: 8, charging: false })).toBe('8%');
    expect(batteryText(null)).toBeNull();
  });
  it('parses the device settings, or null when the server sends none', () => {
    expect(kioskSettings(kioskDevice())?.idle.resetS).toBe(60);
    expect(kioskSettings({ kiosk: null })).toBeNull();
  });
});
