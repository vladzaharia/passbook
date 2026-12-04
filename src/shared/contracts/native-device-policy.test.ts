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
        const want = profile.ops === 'any' ? true : lockedAllowed.has(op);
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
