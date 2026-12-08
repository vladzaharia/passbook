import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureInput } from '../machine/fixtures.test-support.ts';
import { createNativeRuntime } from './native-runtime.ts';

const posted: Record<string, unknown>[] = [];
const bridge = {
  postMessage: (s: string) => posted.push(JSON.parse(s)),
  onmessage: null as ((e: { data: string }) => void) | null,
};
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

function runtime(
  diagnostics = vi.fn().mockResolvedValue(undefined),
  more: Partial<Parameters<typeof createNativeRuntime>[0]> = {},
) {
  const refreshCamera = vi.fn();
  const rt = createNativeRuntime({
    session: () => ({ event: null, scanner: null }) as never,
    dispatch: () => fixtureInput(),
    now: () => 0,
    held: () => false,
    idle: () => false,
    notice: vi.fn(),
    snapshot: () => ({ state: { started: true, block: null, loop: { s: 'ready' } } }) as never,
    nfcReader: () => false,
    syncCameraMode: vi.fn(),
    turnCamera: vi.fn(),
    refreshCamera,
    diagnostics,
    tagEnded: new Set(),
    fail: vi.fn(),
    ...more,
  });
  return { rt, refreshCamera, diagnostics };
}
const emit = (message: object) =>
  bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });
const layout = (posture: string) => ({
  platform: 'android',
  appVersion: '1.0',
  camera: { available: true, permission: 'granted' },
  keyboard: { supported: true, connected: null, connectionObservable: false },
  nfc: { available: true, reading: false, formats: [] },
  vas: { deviceSupported: false, available: false, reader: 'none', reason: '' },
  externalReader: { mode: 'unknown', connected: null },
  customerDisplay: { supported: false, available: false, active: false },
  layout: { posture, division: null },
});

beforeAll(async () => {
  await import('../../../shared/contracts/scanning-sessions.ts');
});

beforeEach(() => {
  posted.length = 0;
  bridge.onmessage = null;
  (globalThis as { PassBookNative?: unknown }).PassBookNative = bridge;
});

describe('native runtime shell', () => {
  it('re-enumerates the camera after a layout change, not on the first snapshot', async () => {
    const { rt, refreshCamera } = runtime();
    emit({ event: 'ready', features: [], capabilities: layout('folded') });
    await flush();
    expect(refreshCamera).not.toHaveBeenCalled();
    emit({ event: 'capabilities', capabilities: layout('folded') });
    await flush();
    expect(refreshCamera).not.toHaveBeenCalled();
    emit({ event: 'capabilities', capabilities: layout('unfolded') });
    await flush();
    expect(refreshCamera).toHaveBeenCalledTimes(1);
    rt.dispose();
  });

  it('sees the fold when several snapshots arrive before the schema load finishes', async () => {
    const { rt, refreshCamera } = runtime();
    emit({ event: 'ready', features: [], capabilities: layout('folded') });
    emit({ event: 'capabilities', capabilities: layout('folded') });
    emit({ event: 'capabilities', capabilities: layout('unfolded') });
    await flush();
    expect(refreshCamera).toHaveBeenCalledTimes(1);
    rt.dispose();
  });

  it('posts crash reports and acknowledges them to the app', async () => {
    const { rt, diagnostics } = runtime();
    const report = { id: 'c1', kind: 'crash', at: 1, appVersion: '1.0', os: 'a14', detail: 'x' };
    emit({ event: 'ready', features: ['crashReports'], capabilities: {} });
    emit({ event: 'crashReports', reports: [report] });
    await flush();
    expect(diagnostics).toHaveBeenCalledWith({ reports: [report] });
    expect(posted.at(-1)).toMatchObject({ op: 'crashReportsAck', ids: ['c1'] });
    rt.dispose();
  });

  it('keeps the reports when the route is not there yet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rt } = runtime(vi.fn().mockRejectedValue(new Error('404')));
    emit({ event: 'ready', features: ['crashReports'], capabilities: {} });
    emit({
      event: 'crashReports',
      reports: [{ id: 'c1', kind: 'anr', at: 1, appVersion: '1', os: 'a', detail: '' }],
    });
    await flush();
    expect(posted.some((m) => m.op === 'crashReportsAck')).toBe(false);
    rt.dispose();
  });

  it('tells the app which inputs are off, once per change, and again after a reset', async () => {
    let nfc = true;
    const all = { camera: true, barcode: true, nfc: true, nfcExternal: true, typed: true };
    const { rt } = runtime(undefined, { inputs: () => ({ ...all, nfc }) });
    const sent = () => posted.filter((m) => m.op === 'inputs');
    emit({ event: 'ready', features: ['inputs'], capabilities: {} });
    await flush();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ barcode: 'auto', nfc: 'auto', nfcExternal: 'auto' });
    rt.syncInputs();
    expect(sent()).toHaveLength(1);
    nfc = false;
    rt.syncInputs();
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toMatchObject({ nfc: 'off' });
    emit({ event: 'ready', features: ['inputs'], capabilities: {} });
    await flush();
    expect(sent()).toHaveLength(3);
    rt.dispose();
  });

  it('sends nothing to an app without the inputs feature, and brings the camera back when a tag sheet ends', async () => {
    const reviveCamera = vi.fn();
    const tagEnded = new Set<(why: 'cancelled' | 'timeout') => void>();
    const { rt } = runtime(undefined, {
      inputs: () => ({ camera: true, barcode: true, nfc: true, nfcExternal: true, typed: true }),
      reviveCamera,
      tagEnded,
    });
    emit({ event: 'ready', features: [], capabilities: {} });
    await flush();
    expect(posted.some((m) => m.op === 'inputs')).toBe(false);
    rt.native?.tagRead('Tap');
    emit({ event: 'cancelled', id: 'tag-1' });
    expect(reviveCamera).toHaveBeenCalledTimes(1);
    rt.dispose();
  });
});
