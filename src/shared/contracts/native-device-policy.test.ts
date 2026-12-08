import { describe, expect, it } from 'vitest';
import { DEVICE_TYPES } from '../scan-roles.ts';
import {
  DEVICE_MODE_PROFILES,
  DEVICE_MODE_RELEASE_WIPE,
  DEVICE_MODE_TEARDOWN,
  isOpAllowed,
  LOCKED_PROFILE_ALLOWED_OPS,
} from './native-device-policy.ts';
import { NativeShellOpSchema } from './native-shell.ts';
import { ReaderOpSchema } from './reader-bridge.ts';
import { DisplayOpSchema } from './scan-displays.ts';
import { TagProgramOpSchema } from './tag-program-bridge.ts';

type Node = { options?: Node[]; shape?: { op?: { value: string } } };
function opNames(n: Node, out = new Set<string>()): Set<string> {
  for (const o of n.options ?? []) opNames(o, out);
  if (n.shape?.op) out.add(n.shape.op.value);
  return out;
}

const contractOps = [
  ...opNames(NativeShellOpSchema as Node),
  ...opNames(ReaderOpSchema as Node),
  ...opNames(TagProgramOpSchema as Node),
  ...opNames(DisplayOpSchema as Node),
].sort();

/** What a locking profile lets through when the op carries no intent. */
const lockedAllowed = new Set([
  'deviceMode',
  'crashReportsAck',
  'readerDiscover',
  'readerPair',
  'readerForget',
  'readerMode',
  'readerCardDone',
  'tagSession',
  'tagSessionEnd',
  'brightness',
  'inputs',
]);

describe('device mode op policy', () => {
  it('finds the ops the contracts define', () => {
    expect(contractOps).toEqual(
      expect.arrayContaining([
        'signIn',
        'lockTask',
        'readerArm',
        'readerApdu',
        'tagSession',
        'apdu',
        'tagCommand',
        'tagWrite',
        'assignDisplays',
        'displayPost',
      ]),
    );
  });

  it('runs every contract op through every profile', () => {
    for (const type of DEVICE_TYPES) {
      const profile = DEVICE_MODE_PROFILES[type];
      for (const op of contractOps) {
        const want =
          op === 'brightness' && profile.brightness !== 'page'
            ? false
            : profile.ops === 'any' || lockedAllowed.has(op);
        expect(isOpAllowed(profile, { op }), `${type} ${op}`).toBe(want);
      }
    }
  });

  it('refuses by intent in a locking profile', () => {
    const k = DEVICE_MODE_PROFILES.kiosk;
    expect(isOpAllowed(k, { op: 'tagSession', intent: 'read' })).toBe(true);
    expect(isOpAllowed(k, { op: 'tagSession' })).toBe(true);
    expect(isOpAllowed(k, { op: 'readerArm', intent: 'read' })).toBe(true);
    expect(isOpAllowed(k, { op: 'readerArm' })).toBe(false);
    for (const op of ['tagSession', 'readerArm']) {
      for (const intent of ['write', 'program', 'other']) {
        expect(isOpAllowed(k, { op, intent }), `${op} ${intent}`).toBe(false);
      }
    }
  });

  it('refuses the dangerous and unknown ops in every locking profile', () => {
    for (const type of ['kiosk', 'customer', 'monitor'] as const) {
      const p = DEVICE_MODE_PROFILES[type];
      for (const op of [
        'signIn',
        'openSettings',
        'openWindow',
        'assignDisplays',
        'displayPost',
        'lockTask',
        'apdu',
        'tagCommand',
        'readerApdu',
        'tagWrite',
        'download',
        'print',
        'share',
        'futureOp',
      ]) {
        expect(isOpAllowed(p, { op }), `${type} ${op}`).toBe(false);
      }
    }
  });

  it('lets a locked scanner page send every scan op it uses', () => {
    // The ops `input/native-reader.ts` and `native-settle.ts` send (`scanSettle` is a feature, not an op).
    const scanOps = [
      'start',
      'stop',
      'result',
      'haptic',
      'scanAck',
      'revise',
      'dropped',
      'nfcRead',
      'tagRead',
      'tagCancel',
    ];
    for (const op of scanOps)
      expect(isOpAllowed(DEVICE_MODE_PROFILES.kiosk, { op }), op).toBe(true);
    expect(isOpAllowed(DEVICE_MODE_PROFILES.kiosk, { op: 'scanSettle' })).toBe(false);
  });

  it('lists only ops that exist or are legacy scan ops', () => {
    const legacy = [
      'hello',
      'start',
      'stop',
      'result',
      'haptic',
      'scanAck',
      'revise',
      'dropped',
      'nfcRead',
      'tagRead',
      'tagCancel',
    ];
    const known = new Set([...contractOps, ...legacy]);
    for (const entry of LOCKED_PROFILE_ALLOWED_OPS) {
      expect(known.has(entry.split(':')[0] as string)).toBe(true);
    }
  });

  it('keeps the wipe out of the reload teardown', () => {
    expect(DEVICE_MODE_RELEASE_WIPE).toEqual([
      'wipeCookie',
      'wipeWebsiteData',
      'wipePushToken',
      'wipeOfflineQueue',
      'wipeCachedRosters',
    ]);
    for (const step of DEVICE_MODE_TEARDOWN) expect(step.startsWith('wipe')).toBe(false);
    for (const w of DEVICE_MODE_RELEASE_WIPE) {
      expect(DEVICE_MODE_TEARDOWN as readonly string[]).not.toContain(w);
    }
  });
});

describe('brightness in the policy', () => {
  it('is in the locked list, once, and nowhere else', () => {
    expect(LOCKED_PROFILE_ALLOWED_OPS.filter((e) => e === 'brightness')).toHaveLength(1);
    for (const type of ['kiosk', 'customer', 'monitor'] as const) {
      expect(isOpAllowed(DEVICE_MODE_PROFILES[type], { op: 'brightness' }), type).toBe(true);
    }
    // The staff profiles take every op (`ops: 'any'`), so the list cannot refuse there: the
    // `brightness` capability does (below), and the shells mirror it.
    for (const type of ['scanner', 'operator'] as const) {
      expect(DEVICE_MODE_PROFILES[type].ops, type).toBe('any');
      expect(isOpAllowed(DEVICE_MODE_PROFILES[type], { op: 'brightness' }), type).toBe(false);
      expect(isOpAllowed(DEVICE_MODE_PROFILES[type], { op: 'haptic' }), type).toBe(true);
    }
    const lists = Object.values(DEVICE_MODE_PROFILES)
      .map((profile) => profile.ops)
      .filter((ops): ops is readonly string[] => ops !== 'any');
    for (const ops of lists) expect(ops).toBe(LOCKED_PROFILE_ALLOWED_OPS);
  });

  it('widens the locked allow-list by brightness and inputs and nothing else', () => {
    // `inputs` masks the shell's own reader policy; `auto` never arms what the profile forbids.
    expect(LOCKED_PROFILE_ALLOWED_OPS.filter((e) => e !== 'brightness' && e !== 'inputs')).toEqual([
      'hello',
      'start',
      'stop',
      'result',
      'haptic',
      'scanAck',
      'revise',
      'dropped',
      'nfcRead',
      'tagRead',
      'tagCancel',
      'crashReportsAck',
      'deviceMode',
      'readerDiscover',
      'readerPair',
      'readerForget',
      'readerMode',
      'readerCardDone',
      'readerArm:read',
      'tagSession:read',
      'tagSessionEnd',
    ]);
  });

  it('restores the backlight in the teardown, and not in the wipe', () => {
    expect(DEVICE_MODE_TEARDOWN).toContain('restoreBrightness');
    expect(DEVICE_MODE_RELEASE_WIPE as readonly string[]).not.toContain('restoreBrightness');
  });

  it('refuses a brightness op carrying an intent in a locking profile', () => {
    expect(isOpAllowed(DEVICE_MODE_PROFILES.kiosk, { op: 'brightness', intent: 'x' })).toBe(false);
  });

  it('pins who owns the backlight per device type, for the shells to mirror', () => {
    const owners = Object.fromEntries(
      Object.entries(DEVICE_MODE_PROFILES).map(([type, profile]) => [type, profile.brightness]),
    );
    expect(owners).toEqual({
      scanner: 'system',
      operator: 'system',
      customer: 'page',
      monitor: 'page',
      kiosk: 'page',
    });
  });

  it('gives the backlight to the page exactly on the locking types', () => {
    for (const [type, profile] of Object.entries(DEVICE_MODE_PROFILES)) {
      expect(profile.brightness === 'page', type).toBe(profile.lock === 'enter');
    }
  });

  it('refuses brightness for a profile that leaves the backlight to the system', () => {
    const profile = { ...DEVICE_MODE_PROFILES.kiosk, brightness: 'system' as const };
    expect(isOpAllowed(profile, { op: 'brightness' })).toBe(false);
    expect(isOpAllowed(profile, { op: 'haptic' })).toBe(true);
  });
});
