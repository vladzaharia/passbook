import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import type { RawRead } from '../input/types.ts';
import { fixtureCard, fixtureCounts } from '../machine/fixtures.test-support.ts';
import { localOutcome } from '../machine/outcome.ts';
import { type ClaimsSlot, claimsOf } from './claims-slot.ts';
import { createRuntime, type ScanRuntime } from './runtime.ts';

const ports = vi.hoisted(() => ({
  camera: { start: vi.fn(), stop: vi.fn(), pause: vi.fn(), resume: vi.fn(), slow: vi.fn() },
  native: {
    shared: { pending: vi.fn(() => false) },
    start: vi.fn(),
    stop: vi.fn(),
    result: vi.fn(),
    customerStatus: vi.fn(),
    customerBranding: vi.fn(),
    dispose: vi.fn(),
    unanswered: vi.fn(() => [] as string[]),
    capabilities: undefined as ((value: Record<string, unknown>) => void) | undefined,
    read: undefined as ((read: RawRead) => unknown) | undefined,
  },
}));
vi.mock('../camera/controller.ts', () => ({ createCamera: () => ports.camera }));
vi.mock('../input/native-reader.ts', () => ({
  connectNativeReader: (options: { read: (read: RawRead) => unknown }) => {
    ports.native.read = options.read;
    return ports.native;
  },
}));
vi.mock('../offline/db.ts', () => ({
  openScanDb: () => Promise.reject(new Error('Storage unavailable')),
}));
vi.mock('../sound/player.ts', () => ({
  sound: {
    enabled: () => false,
    unlock: vi.fn(),
    play: vi.fn(),
    cut: vi.fn(),
    setEnabled: vi.fn(),
  },
}));

let runtime: ScanRuntime | undefined;
afterEach(() => {
  runtime?.dispose();
  runtime = undefined;
  ports.native.shared.pending.mockReturnValue(false);
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

async function start() {
  const api = {
    stats: vi.fn().mockResolvedValue(fixtureCounts()),
    act: vi.fn(() => new Promise(() => {})),
    resolve: vi.fn().mockResolvedValue(localOutcome('system', 'server', fixtureCounts())),
  } as unknown as ScanApi;
  const session = sessionFixture();
  runtime = await createRuntime(session, api, () => null, vi.fn());
  runtime.start();
  return { runtime, session };
}
const claim = (r: ScanRuntime) => {
  const consumer = { read: vi.fn(), refused: vi.fn(), reset: vi.fn() };
  const release = r.claims.acquire('badge', consumer);
  return { consumer, release };
};

describe('runtime input claims', () => {
  it('takes camera, wedge and native reads away from the door, native with drop closed', async () => {
    const { runtime: r } = await start();
    const { consumer } = claim(r);
    expect(r.emit({ method: 'wedge', code: 'PBR1G-abc' })).toBeNull();
    expect(ports.native.read?.({ method: 'camera', code: 'PBR1G-def', format: 'qr' })).toEqual({
      drop: 'closed',
    });
    expect(consumer.read).toHaveBeenCalledTimes(2);
    expect(r.store.getSnapshot().state.loop.s).not.toBe('checking');
  });

  it('refuses a manual check-in while a claim is held, and allows it after release', async () => {
    const { runtime: r } = await start();
    const spy = vi.spyOn(r.store, 'checkIn').mockImplementation(() => undefined);
    const { release } = claim(r);
    r.checkIn(fixtureCard(), 'admit');
    expect(spy).not.toHaveBeenCalled();
    release?.();
    r.checkIn(fixtureCard(), 'admit');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('holds every door input until the native reader acknowledges a cancelled private capture', async () => {
    const { runtime: r } = await start();
    const spy = vi.spyOn(r.store, 'checkIn').mockImplementation(() => undefined);
    const { release } = claim(r);
    ports.native.shared.pending.mockReturnValue(true);
    release?.();
    expect(r.claims.held()).toBe(false);
    expect(r.emit({ method: 'wedge', code: 'PBR1G-abc' })).toBeNull();
    expect(r.emit({ method: 'camera', code: 'PBR1G-abc', format: 'qr' })).toBeNull();
    expect(ports.native.read?.({ method: 'camera', code: 'PBR1G-abc', format: 'qr' })).toEqual({
      error: true,
    });
    r.checkIn(fixtureCard(), 'admit');
    expect(spy).not.toHaveBeenCalled();
    ports.native.shared.pending.mockReturnValue(false);
    r.checkIn(fixtureCard(), 'admit');
    expect(spy).toHaveBeenCalledOnce();
    expect(r.emit({ method: 'wedge', code: 'PBR1G-abc' })).not.toBeNull();
  });

  it('dispose resets a held claim', async () => {
    const { runtime: r } = await start();
    const { consumer } = claim(r);
    r.dispose();
    runtime = undefined;
    expect(consumer.reset).toHaveBeenCalledTimes(1);
  });

  it('a session change (staff signed out or another person) resets the claim; the same session does not', async () => {
    const { runtime: r, session } = await start();
    const { consumer } = claim(r);
    r.update({ ...session });
    expect(consumer.reset).not.toHaveBeenCalled();
    const next: ScanSession = {
      ...session,
      staff: session.staff ? { ...session.staff, id: `${session.staff.id}-2` } : null,
      principal: session.principal === 'admin' ? 'scanner' : 'admin',
    };
    r.update(next);
    expect(consumer.reset).toHaveBeenCalledTimes(1);
    expect(r.claims.held()).toBe(false);
    expect(r.emit({ method: 'wedge', code: 'PBR1G-abc' })).not.toBeNull();
  });

  it('a sign-in that changes the staff id keeps the quiet window: the repeat read is not a door scan', async () => {
    const { runtime: r, session } = await start();
    const { release } = claim(r);
    r.emit({ method: 'wedge', code: 'PBR1G-abc' });
    release?.();
    const next: ScanSession = {
      ...session,
      staff: session.staff ? { ...session.staff, id: `${session.staff.id}-2` } : null,
      principal: session.principal === 'admin' ? 'scanner' : 'admin',
    };
    r.update(next);
    expect(r.emit({ method: 'wedge', code: 'PBR1G-abc' })).toBeNull();
    expect(r.store.getSnapshot().state.loop.s).not.toBe('checking');
  });

  it('a badge still held after the boot sign-in is not a door scan: the slot shares the claims', async () => {
    const slot: ClaimsSlot = { claims: null };
    const signIn = claimsOf(slot, { setTimeout, clearTimeout }, () => 'salt');
    const release = signIn.claims.acquire('badge', { read: vi.fn() });
    signIn.claims.route({ method: 'wedge', code: 'PBR1G-abc' });
    release?.();
    signIn.end();
    const api = {
      stats: vi.fn().mockResolvedValue(fixtureCounts()),
      act: vi.fn(),
      resolve: vi.fn(),
    } as unknown as ScanApi;
    runtime = await createRuntime(sessionFixture(), api, () => null, vi.fn(), slot);
    runtime.start();
    expect(runtime.claims).toBe(slot.claims);
    expect(runtime.emit({ method: 'wedge', code: 'PBR1G-abc' })).toBeNull();
    expect(api.resolve).not.toHaveBeenCalled();
    expect(api.act).not.toHaveBeenCalled();
  });
});
