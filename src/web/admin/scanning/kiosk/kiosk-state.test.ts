import { describe, expect, it } from 'vitest';
import { KIOSK_TIMING } from '@/web/scan/kiosk/timing.ts';
import {
  batteryText,
  buddyLook,
  isPaused,
  kioskChipKey,
  kioskSettings,
  mirrorName,
  readingsStale,
  SCREEN_NAME,
} from './kiosk-state.ts';
import { kioskDevice } from './test-fixtures.ts';

const up = { revoked: false, paired: true, online: true };

describe('kioskChipKey', () => {
  it('reads online, paused, closed, offline and needs pairing', () => {
    expect(kioskChipKey(up, false, 'home')).toBe('online');
    expect(kioskChipKey(up, true, 'paused')).toBe('paused');
    expect(kioskChipKey(up, false, 'closed')).toBe('closed');
    expect(kioskChipKey({ ...up, online: false }, false, 'home')).toBe('offline');
    expect(kioskChipKey({ ...up, paired: false, online: false }, false, null)).toBe('not_paired');
  });
  it('orders Needs pairing, Offline, Paused, Closed, Online', () => {
    expect(kioskChipKey({ ...up, paired: false, online: false }, true, 'paused')).toBe(
      'not_paired',
    );
    expect(kioskChipKey({ ...up, online: false }, true, 'paused')).toBe('offline');
    expect(kioskChipKey(up, true, 'closed')).toBe('paused');
    expect(kioskChipKey({ ...up, revoked: true }, true, 'paused')).toBe('revoked');
  });
  it('is closed once the session ended', () => {
    expect(kioskChipKey(up, false, 'home', true)).toBe('stopped');
  });
});

describe('isPaused', () => {
  const at = 1_000;
  it('shows the admin intent until a newer heartbeat arrives', () => {
    expect(isPaused('home', 500, { paused: true, at })).toBe(true);
    expect(isPaused('home', null, { paused: true, at })).toBe(true);
    expect(isPaused('paused', 500, { paused: false, at })).toBe(false);
  });
  it('trusts a heartbeat sent a full interval after the action', () => {
    const later = at + KIOSK_TIMING.HEARTBEAT;
    expect(isPaused('home', later, { paused: true, at })).toBe(false);
    expect(isPaused('paused', later, { paused: false, at })).toBe(true);
    expect(isPaused('paused', 2_000, undefined)).toBe(true);
  });
  it('does not flip back on a heartbeat sent before the kiosk handled the action', () => {
    const early = at + KIOSK_TIMING.HEARTBEAT - 1;
    expect(isPaused('home', early, { paused: true, at })).toBe(true);
    expect(isPaused('paused', early, { paused: false, at })).toBe(false);
  });
});

describe('readingsStale', () => {
  it('is stale offline or after two heartbeats, never before the first report', () => {
    expect(readingsStale('offline', 1_000, 1_100)).toBe(true);
    expect(readingsStale('online', 1_000, 1_000 + 59_000)).toBe(false);
    expect(readingsStale('online', 1_000, 1_000 + 61_000)).toBe(true);
    expect(readingsStale('offline', null, 5_000)).toBe(false);
  });
});

describe('mirror words', () => {
  it('names every screen and no guest data', () => {
    expect(Object.values(SCREEN_NAME)).toContain('Choosing');
    expect(buddyLook('locked').mood).toBe('sad');
    expect(buddyLook(null).mood).toBe('happy');
  });
  it('names the state when the kiosk is not live', () => {
    expect(mirrorName('offline', 'home')).toBe('Offline');
    expect(mirrorName('not_paired', null)).toBe('Needs pairing');
    expect(mirrorName('online', 'choose')).toBe('Choosing');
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
