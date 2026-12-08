import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { managedSession } from '../../admin/scanning/sessions/test-fixtures.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import type { RawRead } from '../input/types.ts';
import { fixtureCounts } from '../machine/fixtures.test-support.ts';
import { localOutcome } from '../machine/outcome.ts';
import { clearNativeCapabilities, setNativeCapabilities } from './native-capabilities.ts';
import { createRuntime, type ScanRuntime } from './runtime.ts';

const ports = vi.hoisted(() => ({
  camera: {
    start: vi.fn(),
    stop: vi.fn(),
    choose: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    slow: vi.fn(),
  },
  native: {
    start: vi.fn(),
    shell: { inputs: vi.fn(() => true) },
    stop: vi.fn(),
    result: vi.fn(),
    customerStatus: vi.fn(),
    customerBranding: vi.fn(),
    dispose: vi.fn(),
    unanswered: vi.fn(() => [] as string[]),
    capabilities: undefined as ((value: Record<string, unknown>) => void) | undefined,
    read: undefined as ((read: RawRead) => unknown) | undefined,
  },
  cameraEmit: undefined as ((read: RawRead) => void) | undefined,
}));
vi.mock('../camera/controller.ts', () => ({
  createCamera: (_video: unknown, _formats: unknown, emit: (read: RawRead) => void) => {
    ports.cameraEmit = emit;
    return ports.camera;
  },
}));
vi.mock('../input/native-reader.ts', () => ({
  connectNativeReader: (options: {
    capabilities?: (value: Record<string, unknown>) => void;
    read: (read: RawRead) => unknown;
  }) => {
    ports.native.capabilities = options.capabilities;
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
  clearNativeCapabilities();
  ports.native.capabilities = undefined;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
function session(
  surface: 'phone' | 'operator',
  flow: 'auto' | 'choose' = 'auto',
  reader: 'none' | 'barcode' | 'nfc' = 'none',
): ScanSession {
  const base = sessionFixture();
  return {
    ...base,
    scanner: { ...base.scanner!, settings: { ...base.scanner!.settings, flow, reader } },
    workspace: {
      session: managedSession,
      device: { ...managedSession.devices[0]!, effectiveSurface: surface },
    },
  };
}
async function start(surface: 'phone' | 'operator') {
  const api = { stats: vi.fn().mockResolvedValue(fixtureCounts()) } as unknown as ScanApi;
  const announce = vi.fn();
  runtime = await createRuntime(session(surface), api, () => null, announce);
  if (surface === 'operator') runtime.startOperator();
  else runtime.start();
  return { runtime, announce };
}
describe('the Console camera opens on its tap only', () => {
  // No workspace is mounted here: an admin-pinned Console under 640 px runs on the runtime alone.
  for (const reader of ['none', 'barcode', 'nfc'] as const)
    it(`never starts it on its own with reader ${reader}`, async () => {
      const ok = { ...localOutcome('system', 'server', fixtureCounts()), kind: 'ok', local: false };
      const api = {
        stats: vi.fn().mockResolvedValue(fixtureCounts()),
        resolve: vi.fn().mockResolvedValue(ok),
      } as unknown as ScanApi;
      runtime = await createRuntime(session('operator', 'auto', reader), api, () => null, vi.fn());
      runtime.startOperator();
      const refresh = (n: number) => {
        const next = session('operator', n % 2 ? 'choose' : 'auto', reader);
        runtime?.update({ ...next, counts: { ...next.counts, configRev: n } });
      };
      refresh(1); // a staff sign-in or a configRev refetch
      refresh(2);
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      refresh(3); // held while hidden
      hidden.mockReturnValue(false);
      document.dispatchEvent(new Event('visibilitychange'));
      runtime.resume();
      expect(runtime.store.getSnapshot().state.loop.s).toBe('ready');
      const id = runtime.emit({ method: 'wedge', code: 'MEMBER-1' });
      expect(id).toBeTruthy();
      await vi.waitFor(() => expect(api.resolve).toHaveBeenCalled());
      await vi.waitFor(() =>
        expect(runtime?.store.getSnapshot().state.loop.s).not.toBe('checking'),
      );
      expect(ports.camera.start).not.toHaveBeenCalled();
      expect(runtime.store.getSnapshot().state.camera).toBe('off');
      runtime.tapCamera();
      expect(ports.camera.start).toHaveBeenCalledOnce();
    });

  it('hands a Handheld a camera after the Console closed its own', async () => {
    const { runtime } = await start('operator');
    runtime.tapCamera();
    runtime.store.dispatch({ type: 'camera', status: 'live' });
    runtime.closeCamera(); // a decode or Close
    expect(runtime.store.getSnapshot().state.camera).toBe('off');
    runtime.update(session('phone'));
    expect(ports.camera.start).toHaveBeenCalledTimes(2);
    const stops = ports.camera.stop.mock.calls.length;
    runtime.closeCamera(); // the dock unmounting does not stop the Handheld's
    expect(ports.camera.stop).toHaveBeenCalledTimes(stops);
  });

  it('restarts the open Console camera for the Handheld', async () => {
    const { runtime } = await start('operator');
    runtime.tapCamera();
    runtime.store.dispatch({ type: 'camera', status: 'live' });
    runtime.update(session('phone'));
    expect(ports.camera.stop).toHaveBeenCalled();
    expect(ports.camera.start).toHaveBeenCalledTimes(2);
  });

  const layout = (posture: 'folded' | 'unfolded') => ({
    ...managedSession.devices[0]!.capabilities!.native!,
    layout: { posture, division: { x: 420, y: 0, width: 24, height: 800 } },
  });

  it('closes a running camera when a Duo folds into the Console', async () => {
    await setNativeCapabilities(layout('unfolded'));
    const api = { stats: vi.fn().mockResolvedValue(fixtureCounts()) } as unknown as ScanApi;
    runtime = await createRuntime(session('operator'), api, () => null, vi.fn());
    runtime.start();
    expect(ports.camera.start).toHaveBeenCalledOnce();
    runtime.store.dispatch({ type: 'camera', status: 'live' });
    ports.native.capabilities?.(JSON.parse(JSON.stringify(layout('folded'))));
    await vi.waitFor(() => expect(runtime?.store.getSnapshot().state.camera).toBe('off'));
    expect(ports.camera.stop).toHaveBeenCalled();
    runtime.camera.start();
    runtime.camera.choose('front');
    expect(ports.camera.start).toHaveBeenCalledOnce();
    expect(ports.camera.choose).not.toHaveBeenCalled();
    runtime.tapCamera();
    expect(ports.camera.start).toHaveBeenCalledTimes(2);
  });

  it('opens the camera as a Start would when the Duo unfolds', async () => {
    await setNativeCapabilities(layout('folded'));
    const { runtime } = await start('operator');
    expect(ports.camera.start).not.toHaveBeenCalled();
    ports.native.capabilities?.(JSON.parse(JSON.stringify(layout('unfolded'))));
    await vi.waitFor(() => expect(ports.camera.start).toHaveBeenCalledOnce());
    runtime.camera.choose('front');
    expect(ports.camera.choose).toHaveBeenCalledOnce();
  });

  const report = async (posture: 'folded' | 'unfolded') => {
    ports.native.capabilities?.(JSON.parse(JSON.stringify(layout(posture))));
    await setNativeCapabilities(layout(posture)); // queued behind the report's own parse
    await Promise.resolve();
  };

  it('does nothing on a repeat report with the same posture', async () => {
    const request = vi.fn(() => new Promise<never>(() => undefined));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    await setNativeCapabilities(layout('unfolded'));
    const { runtime } = await start('phone');
    runtime.store.dispatch({ type: 'camera', status: 'live' });
    const [starts, stops, wakes] = [
      ports.camera.start.mock.calls.length,
      ports.camera.stop.mock.calls.length,
      request.mock.calls.length,
    ];
    await report('unfolded');
    await report('unfolded');
    expect(ports.camera.start).toHaveBeenCalledTimes(starts);
    expect(ports.camera.stop).toHaveBeenCalledTimes(stops);
    expect(request).toHaveBeenCalledTimes(wakes);
    Reflect.deleteProperty(navigator, 'wakeLock');
  });

  it('turns a tapped dock camera over once when the Duo unfolds', async () => {
    await setNativeCapabilities(layout('folded'));
    const { runtime } = await start('operator');
    runtime.tapCamera();
    runtime.store.dispatch({ type: 'camera', status: 'live' });
    const stops = ports.camera.stop.mock.calls.length;
    await report('unfolded');
    await vi.waitFor(() => expect(ports.camera.start).toHaveBeenCalledTimes(2));
    expect(ports.camera.stop).toHaveBeenCalledTimes(stops + 1);
    runtime.closeCamera(); // the dock unmounting
    expect(ports.camera.stop).toHaveBeenCalledTimes(stops + 1);
    expect(ports.camera.start).toHaveBeenCalledTimes(2);
  });

  it('leaves a fold reported in the background to the visible resume', async () => {
    await setNativeCapabilities(layout('folded'));
    const { runtime } = await start('operator');
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await report('unfolded');
    expect(ports.camera.start).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange')); // the hide lands after the report
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    runtime.resume();
    expect(ports.camera.start).toHaveBeenCalledOnce();
  });
});
