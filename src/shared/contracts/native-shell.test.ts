import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { brightnessNegotiated } from '../screen-brightness.ts';
import {
  BridgeFeaturesSchema,
  CrashReportsSchema,
  MAX_BRIDGE_FEATURES,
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
  { op: 'brightness', id: 'a', level: 0.5, rampMs: 600 },
  { op: 'inputs', barcode: 'auto', nfc: 'off', nfcExternal: 'auto' },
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
  it('names nine features, the new one last', () => {
    expect(NATIVE_SHELL_FEATURES).toEqual([
      'nativeSignIn',
      'shell',
      'insets',
      'crashReports',
      'lockTask',
      'deviceMode',
      'power',
      'brightness',
      'inputs',
    ]);
    expect(NATIVE_SHELL_FEATURES.length).toBeLessThanOrEqual(MAX_BRIDGE_FEATURES);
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

  it('caps features at 32 names of 32 characters', () => {
    expect(BridgeFeaturesSchema.safeParse(Array(32).fill('a')).success).toBe(true);
    expect(BridgeFeaturesSchema.safeParse(Array(33).fill('a')).success).toBe(false);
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

describe('brightness op', () => {
  const parse = (m: object) => NativeShellOpSchema.safeParse({ op: 'brightness', id: 'a', ...m });

  it('bounds the level to 0.05..1 and takes null to hand the backlight back', () => {
    for (const level of [0.05, 0.5, 1, null])
      expect(parse({ level }).success, String(level)).toBe(true);
    for (const level of [0, 0.04, 1.01, -1, '0.5', Number.NaN, undefined]) {
      expect(parse({ level }).success, String(level)).toBe(false);
    }
    expect(parse({}).success).toBe(false);
  });

  it('bounds rampMs to a whole 0..5000 and takes it absent', () => {
    for (const rampMs of [undefined, 0, 1, 5000]) {
      expect(parse({ level: 1, rampMs }).success, String(rampMs)).toBe(true);
    }
    for (const rampMs of [-1, 5001, 1.5, '600', null]) {
      expect(parse({ level: 1, rampMs }).success, String(rampMs)).toBe(false);
    }
  });

  it('is strict, needs an id, and answers with the existing shellResult', () => {
    expect(parse({ level: 1, extra: 1 }).success).toBe(false);
    expect(NativeShellOpSchema.safeParse({ op: 'brightness', level: 1 }).success).toBe(false);
    for (const code of ['UNSUPPORTED', 'NOT_PERMITTED'] as const) {
      expect(
        NativeShellEventSchema.safeParse({ event: 'shellResult', id: 'a', ok: false, code })
          .success,
      ).toBe(true);
    }
  });
});

describe('brightness is additive', () => {
  /** The shell as it was before G15: the same union without the new op. */
  type ShellOp = (typeof NativeShellOpSchema.options)[number];
  const before = z.discriminatedUnion(
    'op',
    NativeShellOpSchema.options.filter((o) => o.shape.op.value !== 'brightness') as [
      ShellOp,
      ...ShellOp[],
    ],
  );
  /** A shell reads each message, runs the ones it knows and ignores the rest. */
  const run = (stream: object[]) =>
    stream.flatMap((m) => {
      const got = before.safeParse(m);
      return got.success ? [got.data.op] : [];
    });
  const stream = [
    { version: 2, op: 'deviceMode', id: 'a' },
    { version: 2, op: 'brightness', id: 'b', level: 0.4, rampMs: 600 },
    { version: 2, op: 'crashReportsAck', ids: ['c1'] },
    { version: 2, op: 'brightness', id: 'c', level: null },
  ];

  it('is ignored by a shell that does not know it, and the rest of the stream still runs', () => {
    expect(run(stream)).toEqual(['deviceMode', 'crashReportsAck']);
    expect(NativeShellOpSchema.options.length - before.options.length).toBe(1);
  });

  it('parses in full by the shell that does', () => {
    expect(stream.every((m) => NativeShellOpSchema.safeParse(m).success)).toBe(true);
  });

  it('lists the feature only through the shell, so the page can tell who understands it', () => {
    const shellsFeatures = NATIVE_SHELL_FEATURES.filter((name) => name !== 'brightness');
    expect(brightnessNegotiated(['brightness'], shellsFeatures)).toBe(false);
    expect(brightnessNegotiated(['brightness'], NATIVE_SHELL_FEATURES)).toBe(true);
    expect(BridgeFeaturesSchema.safeParse([...NATIVE_SHELL_FEATURES, 'scanAck']).success).toBe(
      true,
    );
  });
});

describe('inputs op', () => {
  it('carries all three switches and refuses anything else', () => {
    const ok = { op: 'inputs', barcode: 'off', nfc: 'off', nfcExternal: 'auto' };
    expect(NativeShellOpSchema.safeParse(ok).success).toBe(true);
    expect(NativeShellOpSchema.safeParse({ ...ok, nfc: 'on' }).success).toBe(false);
    expect(NativeShellOpSchema.safeParse({ op: 'inputs', nfc: 'off' }).success).toBe(false);
    expect(NativeShellOpSchema.safeParse({ ...ok, camera: 'off' }).success).toBe(false);
  });
});

describe('feature list cap', () => {
  /** Android's names outside `NATIVE_SHELL_FEATURES` (tag, reader and display bridges). */
  const androidOnly = [
    'nfcReaders',
    'readerHold',
    'tagBlankLift',
    'tagProgram',
    'tagHold',
    'tagWrite',
    'tagWriteRecord',
    'scanAck',
    'scanSettle',
    'displays',
  ];
  /** The worst case a page has to read: every shell feature plus those. */
  const android = [...NATIVE_SHELL_FEATURES, ...androidOnly];

  it('holds the cap at 32, past the 17 names Android already lists', () => {
    expect(MAX_BRIDGE_FEATURES).toBe(32);
    expect(android.length).toBeGreaterThan(16);
    expect(BridgeFeaturesSchema.safeParse(android).success).toBe(true);
    expect(android.length).toBeLessThanOrEqual(MAX_BRIDGE_FEATURES);
    expect(new Set(android).size).toBe(android.length);
  });

  it('refuses a list one past the cap and a name past the length limit', () => {
    const names = Array.from({ length: MAX_BRIDGE_FEATURES + 1 }, (_, i) => `f${i}`);
    expect(BridgeFeaturesSchema.safeParse(names.slice(0, MAX_BRIDGE_FEATURES)).success).toBe(true);
    expect(BridgeFeaturesSchema.safeParse(names).success).toBe(false);
  });
});
