import { describe, expect, it } from 'vitest';
import {
  BridgeFeaturesSchema,
  CrashReportsSchema,
  NATIVE_SHELL_FEATURES,
  NativeShellEventSchema,
  NativeShellOpSchema,
  parseNativeUserAgent,
} from './native-shell.ts';

const report = {
  id: 'c1',
  kind: 'anr',
  at: 1,
  appVersion: '1.2.0',
  os: 'android 15',
  detail: 'x',
};

const ops = [
  { op: 'signIn', id: 'a', next: '/scan', stepUp: true, prompt: 'login' },
  { op: 'openSettings', id: 'a', target: 'nfc' },
  { op: 'openWindow', id: 'a', kind: 'admin', path: '/admin' },
  { op: 'crashReportsAck', ids: ['c1'] },
  { op: 'lockTask', id: 'a', on: true },
  { op: 'deviceMode', id: 'a' },
];
const events = [
  { event: 'signInEnded', id: 'a', outcome: 'failed', code: 'STATE_MISMATCH' },
  { event: 'shellResult', id: 'a', ok: false, code: 'NO_TARGET' },
  { event: 'insets', top: 24, right: 0, bottom: 16, left: 0, ime: 0 },
  { event: 'crashReports', reports: [report] },
  { event: 'lockTask', id: 'a', on: true, ok: false, code: 'NOT_PERMITTED' },
  {
    event: 'deviceMode',
    type: 'kiosk',
    configEpoch: 3,
    suspended: false,
    lock: 'asam',
    lockSupport: 'auto',
    ok: true,
  },
  { event: 'lockChanged', lock: 'none', lockSupport: 'manual' },
  { event: 'power', pct: 80, charging: true },
];

describe('native shell contract', () => {
  it('names seven features', () => {
    expect(NATIVE_SHELL_FEATURES).toEqual([
      'nativeSignIn',
      'shell',
      'insets',
      'crashReports',
      'lockTask',
      'deviceMode',
      'power',
    ]);
  });

  it.each(ops)('op $op accepts a valid message and refuses an unknown field', (o) => {
    expect(NativeShellOpSchema.safeParse({ version: 2, ...o }).success).toBe(true);
    expect(NativeShellOpSchema.safeParse({ ...o, extra: 1 }).success).toBe(false);
  });

  it.each(events)('event $event accepts a valid message and strips an unknown field', (e) => {
    expect(NativeShellEventSchema.safeParse({ version: 2, ...e }).success).toBe(true);
    const out = NativeShellEventSchema.parse({ ...e, extra: 1 });
    expect(out).not.toHaveProperty('extra');
  });

  it('refuses off-site sign-in and window paths', () => {
    for (const next of [
      'https://evil.test',
      '//evil.test',
      '/\\evil',
      'scan',
      '/auth/native/start',
      '/a\\b',
      '/x/../admin',
    ]) {
      expect(NativeShellOpSchema.safeParse({ op: 'signIn', id: 'a', next }).success).toBe(false);
    }
  });

  it('refuses unknown enum values', () => {
    expect(
      NativeShellOpSchema.safeParse({ op: 'openSettings', id: 'a', target: 'wifi' }).success,
    ).toBe(false);
    expect(
      NativeShellEventSchema.safeParse({ event: 'signInEnded', id: 'a', outcome: 'ok' }).success,
    ).toBe(false);
  });

  it('bounds crash reports', () => {
    expect(CrashReportsSchema.safeParse(Array(20).fill(report)).success).toBe(true);
    expect(CrashReportsSchema.safeParse(Array(21).fill(report)).success).toBe(false);
    expect(CrashReportsSchema.safeParse([{ ...report, detail: 'x'.repeat(201) }]).success).toBe(
      false,
    );
  });

  it('refuses URLs and emails in crash text', () => {
    for (const detail of ['https://x.test/a?b=1', 'a@b.test']) {
      expect(CrashReportsSchema.safeParse([{ ...report, detail }]).success).toBe(false);
    }
    expect(
      CrashReportsSchema.safeParse([{ ...report, detail: 'SIGSEGV #4, code 11' }]).success,
    ).toBe(true);
  });

  it('caps features at 16 names of 32 characters', () => {
    expect(BridgeFeaturesSchema.safeParse(Array(16).fill('a')).success).toBe(true);
    expect(BridgeFeaturesSchema.safeParse(Array(17).fill('a')).success).toBe(false);
    expect(BridgeFeaturesSchema.safeParse(['a'.repeat(33)]).success).toBe(false);
  });

  it('parses the user agent marker', () => {
    expect(
      parseNativeUserAgent('Mozilla/5.0 (Linux) Chrome/130 PassBookStaff/1.4.2 (android)'),
    ).toEqual({ version: '1.4.2', platform: 'android' });
    expect(parseNativeUserAgent('Mozilla/5.0 PassBookStaff/2.0 (ios)')?.platform).toBe('ios');
    expect(parseNativeUserAgent('Mozilla/5.0 PassBookStaff/1.0 (windows)')).toBeNull();
    expect(parseNativeUserAgent('Mozilla/5.0 Safari')).toBeNull();
    expect(parseNativeUserAgent(null)).toBeNull();
  });
});
