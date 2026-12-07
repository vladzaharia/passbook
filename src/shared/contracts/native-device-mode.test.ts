import { describe, expect, it } from 'vitest';
import { DEVICE_TYPES } from '../scan-roles.ts';
import {
  NativeDeviceModeEventSchema,
  nextLockedIdentity,
  readModeResponse,
  reboundIdentity,
  releasesLock,
  reportedLock,
} from './native-device-mode.ts';
import { DEVICE_MODE_PROFILES } from './native-device-policy.ts';
import { NativeShellEventSchema, NativeShellOpSchema } from './native-shell.ts';
import { NativeLockSchema } from './scan-device.ts';

const ok = {
  event: 'deviceMode',
  type: 'kiosk',
  configEpoch: 3,
  suspended: false,
  lock: 'guided',
  lockSupport: 'manual',
  ok: true,
};

describe('device mode contract', () => {
  it('takes a hint with only an id, and no type', () => {
    expect(NativeShellOpSchema.safeParse({ op: 'deviceMode', id: 'a' }).success).toBe(true);
    for (const extra of [{ type: 'kiosk' }, { lock: 'asam' }, { on: true }]) {
      expect(NativeShellOpSchema.safeParse({ op: 'deviceMode', id: 'a', ...extra }).success).toBe(
        false,
      );
    }
    expect(NativeShellOpSchema.safeParse({ op: 'deviceMode' }).success).toBe(false);
    expect(NativeShellOpSchema.safeParse({ op: 'setDeviceMode', id: 'a' }).success).toBe(false);
  });

  it('has no page op that sets a type, a profile or a lock', () => {
    const names = NativeShellOpSchema.options.map((o) => o.shape.op.value);
    expect(names.filter((n) => /type|profile|mode|lock/i.test(n)).sort()).toEqual([
      'deviceMode',
      'lockTask',
    ]);
  });

  it('accepts a read at boot (no id) and a failure without a type', () => {
    expect(NativeShellEventSchema.safeParse(ok).success).toBe(true);
    const fail = {
      event: 'deviceMode',
      lock: 'none',
      lockSupport: 'none',
      ok: false,
      code: 'READ_FAILED',
    };
    expect(NativeShellEventSchema.safeParse(fail).success).toBe(true);
    expect(NativeShellEventSchema.safeParse({ ...fail, code: 'BOOM' }).success).toBe(false);
  });

  it('ties ok to type, epoch and code', () => {
    expect(NativeDeviceModeEventSchema.safeParse({ ...ok, type: undefined }).success).toBe(false);
    expect(NativeDeviceModeEventSchema.safeParse({ ...ok, configEpoch: undefined }).success).toBe(
      false,
    );
    expect(NativeDeviceModeEventSchema.safeParse({ ...ok, code: 'LOCK_FAILED' }).success).toBe(
      false,
    );
    expect(NativeDeviceModeEventSchema.safeParse({ ...ok, ok: false }).success).toBe(false);
  });

  it('refuses unknown types, locks and negative epochs', () => {
    expect(NativeDeviceModeEventSchema.safeParse({ ...ok, type: 'staff' }).success).toBe(false);
    expect(NativeDeviceModeEventSchema.safeParse({ ...ok, lock: 'managed' }).success).toBe(false);
    expect(NativeDeviceModeEventSchema.safeParse({ ...ok, configEpoch: -1 }).success).toBe(false);
    expect(NativeDeviceModeEventSchema.safeParse({ ...ok, lockSupport: 'yes' }).success).toBe(
      false,
    );
  });

  it('bounds power', () => {
    const p = { event: 'power', pct: 50, charging: false };
    expect(NativeShellEventSchema.safeParse(p).success).toBe(true);
    for (const bad of [{ pct: 101 }, { pct: -1 }, { pct: 1.5 }, { charging: 'yes' }]) {
      expect(NativeShellEventSchema.safeParse({ ...p, ...bad }).success).toBe(false);
    }
  });

  it('accepts power without a battery reading', () => {
    expect(NativeShellEventSchema.safeParse({ event: 'power', thermalState: 'off' }).success).toBe(
      true,
    );
    expect(NativeShellEventSchema.safeParse({ event: 'power' }).success).toBe(true);
  });

  it('accepts an optional thermal state on power', () => {
    const p = { event: 'power', pct: 50, charging: false };
    for (const thermalState of ['nominal', 'slow', 'off']) {
      expect(NativeShellEventSchema.safeParse({ ...p, thermalState }).success).toBe(true);
    }
    expect(NativeShellEventSchema.safeParse({ ...p, thermalState: 'hot' }).success).toBe(false);
  });

  it('maps every lock onto the report lock', () => {
    const out = (['none', 'guided', 'asam', 'pinned', 'lockTask'] as const).map(reportedLock);
    expect(out).toEqual(['none', 'manual', 'managed', 'pinned', 'managed']);
    for (const l of out) expect(NativeLockSchema.safeParse(l).success).toBe(true);
  });

  it('locks Kiosk, Customer screen and Monitor and leaves staff types alone', () => {
    expect(Object.keys(DEVICE_MODE_PROFILES).sort()).toEqual([...DEVICE_TYPES].sort());
    for (const t of ['kiosk', 'customer', 'monitor'] as const) {
      const p = DEVICE_MODE_PROFILES[t];
      expect([p.lock, p.awake, p.bars, p.secondaries]).toEqual([
        'enter',
        'always',
        'hidden',
        'off',
      ]);
      expect(p.navigation).toBe('scanOnly');
    }
    expect(DEVICE_MODE_PROFILES.scanner.navigation).toBe('app');
    expect(DEVICE_MODE_PROFILES.scanner.lock).toBe('leave');
    expect(DEVICE_MODE_PROFILES.operator.lock).toBe('leave');
  });

  it('releases the lock only for the locked device and org, on a staff type or a 401 with a reason', () => {
    const locked = { deviceId: 'd1', orgId: 'o1' };
    const r = (type: 'scanner' | 'operator' | 'kiosk' | 'customer' | 'monitor', over = {}) =>
      releasesLock({ kind: 'type', deviceId: 'd1', orgId: 'o1', type, ...over }, locked);
    expect(r('scanner')).toBe(true);
    expect(r('operator')).toBe(true);
    for (const t of ['kiosk', 'customer', 'monitor'] as const) expect(r(t)).toBe(false);
    expect(r('scanner', { deviceId: 'd2' })).toBe(false);
    expect(r('scanner', { orgId: 'o2' })).toBe(false);
    expect(releasesLock({ kind: 'type', deviceId: 'd1', orgId: 'o1', type: 'scanner' }, null)).toBe(
      false,
    );
    const gone = (over: object) =>
      releasesLock({ kind: 'unauthorized', reason: 'unpaired', ...over }, locked);
    expect(gone({ deviceId: 'd1' })).toBe(true);
    expect(gone({ deviceId: 'd1', orgId: 'o1' })).toBe(true);
    expect(gone({ deviceId: 'd2' })).toBe(false);
    expect(gone({ deviceId: 'd1', orgId: 'o2' })).toBe(false);
    expect(gone({})).toBe(false);
    expect(releasesLock({ kind: 'unauthorized', reason: 'unpaired', deviceId: 'd1' }, null)).toBe(
      false,
    );
    expect(releasesLock({ kind: 'unauthorized', reason: 'removed', deviceId: 'd1' }, locked)).toBe(
      false,
    );
    expect(releasesLock({ kind: 'unauthorized' }, locked)).toBe(false);
    expect(releasesLock({ kind: 'failed' }, locked)).toBe(false);
  });

  it('parses the read: a redirect, another code or a bare 401 keeps the lock', () => {
    const problem = { type: 'about:blank', title: 'x', status: 401, detail: 'x', deviceId: 'd1' };
    const gone = (o: object) => ({ status: 401, redirected: false, body: { ...problem, ...o } });
    expect(readModeResponse(gone({ code: 'SCANNER_REVOKED', reason: 'unpaired' }))).toEqual({
      kind: 'unauthorized',
      reason: 'unpaired',
      deviceId: 'd1',
      orgId: undefined,
    });
    expect(readModeResponse(gone({ code: 'SCANNER_REVOKED', reason: 'removed' }))).toEqual({
      kind: 'unauthorized',
      reason: 'removed',
      deviceId: 'd1',
      orgId: undefined,
    });
    for (const bad of [
      gone({ code: 'SCANNER_REVOKED' }),
      {
        status: 401,
        redirected: false,
        body: { ...problem, code: 'SCANNER_REVOKED', reason: 'unpaired', deviceId: undefined },
      },
      gone({ code: 'UNAUTHENTICATED', reason: 'unpaired' }),
      { ...gone({ code: 'SCANNER_REVOKED', reason: 'unpaired' }), redirected: true },
      { status: 403, redirected: false, body: {} },
      { status: 401, redirected: false, body: '<html>' },
    ]) {
      expect(readModeResponse(bad)).toEqual({ kind: 'failed' });
    }
    const read = { deviceId: 'd1', orgId: 'o1', type: 'kiosk', configEpoch: 1, suspended: false };
    expect(readModeResponse({ status: 200, redirected: false, body: read })).toEqual({
      kind: 'type',
      ...read,
    });
    expect(readModeResponse({ status: 200, redirected: true, body: read })).toEqual({
      kind: 'failed',
    });
    expect(readModeResponse({ status: 200, redirected: false, body: { type: 'kiosk' } })).toEqual({
      kind: 'failed',
    });
  });

  it('never replaces the locked identity: a re-pair into another org keeps the lock', () => {
    const locked = { deviceId: 'd1', orgId: 'o1' };
    const other = { deviceId: 'd9', orgId: 'o9' };
    expect(nextLockedIdentity(null, other, true)).toEqual(other);
    expect(nextLockedIdentity(null, other, false)).toBeNull();
    expect(nextLockedIdentity(locked, other, true)).toEqual(locked);
    expect(nextLockedIdentity(locked, other, false)).toEqual(locked);
    const repaired = { kind: 'type', ...other, type: 'scanner' } as const;
    expect(releasesLock(repaired, nextLockedIdentity(locked, other, false))).toBe(false);
    expect(
      releasesLock(
        { kind: 'unauthorized', reason: 'unpaired', ...other },
        nextLockedIdentity(locked, other, true),
      ),
    ).toBe(false);
  });

  describe('reboundIdentity', () => {
    const locked = { deviceId: 'x', orgId: 'o' };
    const read = (over: Record<string, unknown> = {}) =>
      ({ kind: 'type', deviceId: 'd', orgId: 'o', type: 'kiosk', replaces: 'x', ...over }) as never;

    it('rebinds to the replacing device in the locked org', () => {
      const next = reboundIdentity(locked, read());
      expect(next).toEqual({ deviceId: 'd', orgId: 'o' });
      expect(releasesLock(read({ type: 'scanner' }), next)).toBe(true);
    });
    it('a kiosk read after the rebind keeps the lock', () => {
      expect(releasesLock(read(), reboundIdentity(locked, read()))).toBe(false);
    });
    it('never rebinds when replaces equals deviceId', () => {
      expect(reboundIdentity(locked, read({ deviceId: 'x', replaces: 'x' }))).toEqual(locked);
      expect(reboundIdentity(locked, read({ deviceId: 'd', replaces: 'd' }))).toEqual(locked);
    });
    it('keeps the lock for another org', () => {
      expect(reboundIdentity(locked, read({ orgId: 'o2' }))).toEqual(locked);
    });
    it('keeps the lock when replaces names another device or is absent', () => {
      expect(reboundIdentity(locked, read({ replaces: 'y' }))).toEqual(locked);
      expect(reboundIdentity(locked, read({ replaces: undefined }))).toEqual(locked);
    });
    it('never rebinds on an unauthorized read', () => {
      const bad = { kind: 'unauthorized', reason: 'unpaired', deviceId: 'd', orgId: 'o' } as const;
      expect(reboundIdentity(locked, bad)).toEqual(locked);
      expect(reboundIdentity(locked, { kind: 'failed' })).toEqual(locked);
    });
    it('ignores replaces with no locked identity', () => {
      expect(reboundIdentity(null, read())).toBeNull();
    });
    it('is a no-op for the repeat read after the rebind', () => {
      const next = reboundIdentity(locked, read());
      expect(reboundIdentity(next, read())).toEqual(next);
    });
    it('passes replaces through readModeResponse', () => {
      const body = {
        deviceId: 'd',
        orgId: 'o',
        type: 'kiosk',
        configEpoch: 1,
        suspended: false,
        replaces: 'x',
      };
      expect(readModeResponse({ status: 200, redirected: false, body })).toMatchObject({
        replaces: 'x',
      });
    });
  });
});
