import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBus } from '../input/bus.ts';
import { fixtureState } from '../machine/fixtures.test-support.ts';
import type { ScanEvent, ScanState, Unsure } from '../machine/types.ts';
import { rosterHash } from '../offline/hash.ts';
import { createNativeRuntime } from './native-runtime.ts';
import { createRescan } from './rescan.ts';

const CODE = 'TICKET-0001-ABCDEF';
const bridge = {
  postMessage: (): unknown => undefined,
  onmessage: null as ((e: { data: string }) => void) | null,
};

beforeAll(async () => {
  await import('../../../shared/contracts/scanning-sessions.ts');
}, 60_000);

beforeEach(() => {
  bridge.onmessage = null;
  (globalThis as { PassBookNative?: unknown }).PassBookNative = bridge;
});

describe('native reads and the rescan stamp', () => {
  it('stamps a native re-read of an unsure code with the row signature', async () => {
    const sig = `h:${await rosterHash(CODE)}`;
    const unsure = [
      { key: 'k1', sig, draft: { actionId: 'auto', amount: null }, at: 1, state: 'retrying' },
    ] as Unsure[];
    const events: ScanEvent[] = [];
    const bus = createBus({
      dispatch: (e) => events.push(e),
      clock: { now: () => 1 },
      ids: { id: () => 'i1' },
      origins: [],
    });
    const rescan = createRescan(() => unsure, { now: () => 1 });
    const state: ScanState = fixtureState();
    const rt = createNativeRuntime({
      session: () => ({ event: null, scanner: null }) as never,
      dispatch: (read) => rescan.take(read, bus) ?? bus.emit(read),
      now: () => 0,
      held: () => false,
      idle: () => false,
      notice: vi.fn(),
      snapshot: () => ({ state }),
      nfcReader: () => false,
      syncCameraMode: vi.fn(),
      turnCamera: vi.fn(),
      refreshCamera: vi.fn(),
      diagnostics: vi.fn(),
      tagEnded: new Set(),
      fail: vi.fn(),
    });
    bridge.onmessage?.({
      data: JSON.stringify({ version: 2, event: 'ready', features: ['scanAck'], capabilities: {} }),
    });
    bridge.onmessage?.({
      data: JSON.stringify({ version: 2, event: 'scan', id: 'n1', source: 'barcode', value: CODE }),
    });
    await vi.waitFor(() => expect(events).toHaveLength(1));
    const e = events[0];
    expect(e?.type === 'read' ? e.input.sig : null).toBe(sig);
    rt.dispose();
  });
});
