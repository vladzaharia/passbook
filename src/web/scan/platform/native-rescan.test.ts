import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBus } from '../input/bus.ts';
import { fixtureState } from '../machine/fixtures.test-support.ts';
import { fakeClock, fakeDeps, flush } from '../machine/store.test-support.ts';
import { createScanStore } from '../machine/store.ts';
import type { ScanEvent, Unsure } from '../machine/types.ts';
import { rosterHash } from '../offline/hash.ts';
import { createNativeRuntime } from './native-runtime.ts';
import { createRescan } from './rescan.ts';

const CODE = 'TICKET-0001-ABCDEF';
const posted: Record<string, unknown>[] = [];
const bridge = {
  postMessage: (s: string): unknown => posted.push(JSON.parse(s)),
  onmessage: null as ((e: { data: string }) => void) | null,
};

beforeAll(async () => {
  await import('../../../shared/contracts/scanning-sessions.ts');
}, 60_000);

beforeEach(() => {
  posted.length = 0;
  bridge.onmessage = null;
  (globalThis as { PassBookNative?: unknown }).PassBookNative = bridge;
});

const send = (message: object) =>
  bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });

async function harness() {
  const sig = `h:${await rosterHash(CODE)}`;
  const row = {
    key: 'k1',
    sig,
    draft: { actionId: 'auto', amount: null },
    at: 1,
    state: 'retrying',
  } as Unsure;
  const clock = fakeClock();
  const { deps } = fakeDeps(clock);
  const store = createScanStore(deps, fixtureState({ unsure: [row] }));
  const reads: ScanEvent[] = [];
  const bus = createBus({
    dispatch: (e) => {
      reads.push(e);
      store.dispatch(e);
    },
    clock,
    ids: { id: deps.ids.id },
    origins: [],
  });
  const rescan = createRescan(() => store.getSnapshot().state.unsure, clock);
  const rt = createNativeRuntime({
    session: () => ({ event: null, scanner: null }) as never,
    dispatch: (read) => rescan.stamp(read, bus),
    now: () => clock.now(),
    held: () => false,
    idle: () => false,
    notice: vi.fn(),
    snapshot: store.getSnapshot,
    nfcReader: () => false,
    syncCameraMode: vi.fn(),
    turnCamera: vi.fn(),
    refreshCamera: vi.fn(),
    diagnostics: vi.fn(),
    tagEnded: new Set(),
    fail: vi.fn(),
  });
  store.subscribe(() => rt.sync(store.getSnapshot().state));
  send({ event: 'ready', features: ['scanAck'], capabilities: {} });
  return {
    rt,
    reads,
    sigOf: (i: number) => (reads[i]?.type === 'read' ? reads[i].input.sig : null),
    sig,
  };
}

describe('native reads and the rescan stamp', () => {
  it('stamps a native re-read with the row signature and answers it', async () => {
    const h = await harness();
    send({ event: 'scan', id: 'n1', source: 'barcode', value: CODE });
    await vi.waitFor(() => expect(h.reads).toHaveLength(1));
    expect(h.sigOf(0)).toBe(h.sig);
    await vi.waitFor(() =>
      expect(posted.find((m) => m.op === 'result' && m.id === 'n1')).toBeDefined(),
    );
    await flush();
    expect(posted.filter((m) => m.id === 'n1' && m.op === 'result')).toEqual([
      expect.objectContaining({ id: 'n1', outcome: expect.not.stringMatching(/^error$/) }),
    ]);
    h.rt.dispose();
  });

  it('gives a second native re-read inside 30 s the same token', async () => {
    const h = await harness();
    send({ event: 'scan', id: 'n1', source: 'barcode', value: CODE });
    await vi.waitFor(() => expect(h.reads).toHaveLength(1));
    send({ event: 'scan', id: 'n2', source: 'barcode', value: CODE });
    await vi.waitFor(() => expect(h.reads).toHaveLength(2));
    expect(h.sigOf(1)).toBe(h.sig);
    h.rt.dispose();
  });
});
