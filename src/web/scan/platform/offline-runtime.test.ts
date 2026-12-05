import { afterEach, describe, expect, it, vi } from 'vitest';
import vector from '../../../shared/scan-offline-seal-vector.json';
import type { StoredRow } from '../offline/queue-store.ts';
import { openSealer } from '../offline/seal.ts';
import { createMemoryUnsureStore } from '../offline/unsure-store.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { connectOffline } from './offline-runtime.ts';

afterEach(() => vi.restoreAllMocks());

describe('connectOffline', () => {
  it('queues a read sealed, with no code at rest', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const queue = createMemoryKeyValue<StoredRow>();
    const dispatch = vi.fn();
    const session = {
      scanner: { id: vector.scannerId, settings: { whenOffline: 'decide' }, timeZone: 'UTC' },
      counts: { configRev: 1 },
    } as never;
    const controller = connectOffline({
      scanner: (session as { scanner: never }).scanner,
      api: {} as never,
      stores: {
        unsure: createMemoryUnsureStore(),
        queue,
        roster: createMemoryKeyValue(),
        meta: createMemoryKeyValue(),
      },
      clock: {
        now: () => 1_800_000_000_000,
        setTimeout: () => 0,
        clearTimeout: () => undefined,
      } as never,
      store: { getSnapshot: () => ({ state: { counts: null } }), dispatch } as never,
      sealer: await openSealer({ offlineSeal: { kid: vector.kid, spki: vector.spki } }),
      session: () => session,
    });
    expect(controller).not.toBeNull();
    await controller?.decide(
      vector.idempotencyKey,
      { id: 'i', at: 1, sig: `c:${vector.code}`, method: 'camera', code: vector.code } as never,
      true,
    );
    const rows = await queue.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sealed).toBeDefined();
    expect(rows[0]).not.toHaveProperty('code');
    expect(JSON.stringify(rows)).not.toContain(vector.code);
  });
});
