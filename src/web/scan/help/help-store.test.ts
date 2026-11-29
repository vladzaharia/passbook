import { describe, expect, it } from 'vitest';
import { act, flush, req, setup } from './help-store.test-support.ts';
import { RING_DEDUPE_MS } from './help-store.ts';

describe('help store', () => {
  it('rings once for a doorbell and a poll of the same request', async () => {
    const { api, store, onRing, tick } = setup();
    store.setResponder(true);
    api.listHelp.mockResolvedValue({ items: [req()], nextCursor: null });
    await store.doorbell('h1', 'normal');
    await store.refreshOpen();
    expect(onRing).toHaveBeenCalledTimes(1);
    expect(onRing).toHaveBeenCalledWith({ id: 'h1', level: 'normal', source: 'hub' });
    // The re-ring at 45 s is a new ring.
    tick(RING_DEDUPE_MS + 1);
    await store.doorbell('h1', 'escalated');
    expect(onRing).toHaveBeenCalledTimes(2);
  });

  it('rings a request first seen by poll, but not one claimed by someone else', async () => {
    const { api, store, onRing } = setup();
    store.setResponder(true);
    api.listHelp.mockResolvedValue({
      items: [req(), req({ id: 'h2', state: 'claimed', version: 1 })],
      nextCursor: null,
    });
    await store.refreshOpen();
    expect(onRing).toHaveBeenCalledTimes(1);
    expect(onRing).toHaveBeenCalledWith({ id: 'h1', level: 'normal', source: 'poll' });
    expect(store.getSnapshot().open.map((r) => r.id)).toEqual(['h1', 'h2']);
  });

  it('does not ring a doorbell for a request that is no longer open', async () => {
    const { api, store, onRing } = setup();
    store.setResponder(true);
    api.listHelp.mockResolvedValue({
      items: [req({ state: 'claimed', version: 1 })],
      nextCursor: null,
    });
    await store.doorbell('h1', 'normal');
    expect(onRing).not.toHaveBeenCalled();
  });

  it('keeps the newer version when an older read arrives late', async () => {
    const { api, store } = setup();
    store.setResponder(true);
    api.listHelp.mockResolvedValue({
      items: [req({ state: 'claimed', version: 3 })],
      nextCursor: null,
    });
    await store.refreshOpen();
    api.listHelp.mockResolvedValue({ items: [req({ version: 1 })], nextCursor: null });
    await store.refreshOpen();
    expect(store.getSnapshot().open[0]?.state).toBe('claimed');
  });

  it('redeems an approved request once with the held act', async () => {
    const { api, store, onRedeemed } = setup();
    await store.raise({ kind: 'approval', topic: 'act', act, idempotencyKey: 'r1' });
    expect(store.getSnapshot().lastResponders).toBe(2);
    api.helpDetail.mockResolvedValue({
      request: req({ state: 'approved', version: 2, grantExpiresAt: 50_000 }),
      card: { holder: null, passLabel: null, photoUrl: null },
    });
    await Promise.all([store.stateChanged('h1'), store.stateChanged('h1')]);
    await flush();
    expect(api.act).toHaveBeenCalledTimes(1);
    expect(api.act).toHaveBeenCalledWith({ ...act, approval: { requestId: 'h1' } });
    expect(onRedeemed).toHaveBeenCalledWith('h1', { redeemed: { kind: 'ok' } });
    expect(store.holds('h1')).toBe(false);
  });

  it('redeems an undo with the key made at hold time, on every retry', async () => {
    const { api, store } = setup();
    await store.raise({
      kind: 'approval',
      topic: 'undo',
      undo: { scanId: 'x1' },
      idempotencyKey: 'r1',
    });
    const approved = (version: number) => ({
      request: req({ state: 'approved', version, grantExpiresAt: 50_000 }),
      card: { holder: null, passLabel: null, photoUrl: null },
    });
    api.undo.mockRejectedValueOnce(Object.assign(new Error('net'), { status: 0 }));
    api.helpDetail.mockResolvedValue(approved(2));
    await store.stateChanged('h1');
    api.helpDetail.mockResolvedValue(approved(3));
    await store.stateChanged('h1');
    const keys = api.undo.mock.calls.map(
      (c) => (c as unknown as [string, { idempotencyKey: string }])[1].idempotencyKey,
    );
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('keeps the hold when offline and retries on the next read', async () => {
    const { api, store, onRedeemed } = setup();
    await store.raise({ kind: 'approval', topic: 'act', act, idempotencyKey: 'r1' });
    api.helpDetail.mockResolvedValue({
      request: req({ state: 'approved', version: 2, grantExpiresAt: 50_000 }),
      card: { holder: null, passLabel: null, photoUrl: null },
    });
    api.act.mockRejectedValueOnce(Object.assign(new Error('net'), { status: 0 }));
    await store.stateChanged('h1');
    expect(store.holds('h1')).toBe(true);
    expect(onRedeemed).not.toHaveBeenCalled();
    api.helpDetail.mockResolvedValue({
      request: req({ state: 'approved', version: 3, grantExpiresAt: 50_000 }),
      card: { holder: null, passLabel: null, photoUrl: null },
    });
    await store.stateChanged('h1');
    expect(api.act).toHaveBeenCalledTimes(2);
  });

  it('reports a lapsed grant without calling the server', async () => {
    const { api, store, onRedeemed } = setup();
    await store.raise({ kind: 'approval', topic: 'act', act, idempotencyKey: 'r1' });
    api.helpDetail.mockResolvedValue({
      request: req({ state: 'approved', version: 2, grantExpiresAt: 1500 }),
      card: { holder: null, passLabel: null, photoUrl: null },
    });
    await store.stateChanged('h1');
    expect(api.act).not.toHaveBeenCalled();
    expect(onRedeemed).toHaveBeenCalledWith('h1', { lapsed: true });
  });

  it('reports a refused grant as lapsed', async () => {
    const { api, store, onRedeemed } = setup();
    await store.raise({ kind: 'approval', topic: 'act', act, idempotencyKey: 'r1' });
    api.helpDetail.mockResolvedValue({
      request: req({ state: 'approved', version: 2, grantExpiresAt: 50_000 }),
      card: { holder: null, passLabel: null, photoUrl: null },
    });
    api.act.mockRejectedValue(Object.assign(new Error('x'), { status: 409 }));
    await store.stateChanged('h1');
    expect(onRedeemed).toHaveBeenCalledWith('h1', { lapsed: true });
  });

  it('polls only while the hub is away', async () => {
    const { store } = setup();
    expect(store.pollDelay()).toBeNull();
    store.setResponder(true);
    expect(store.pollDelay()).toBe(10_000);
    await store.raise({ kind: 'help', topic: 'scanner_help', idempotencyKey: 'r1' });
    expect(store.pollDelay()).toBe(5000);
    store.setHubUp(true);
    expect(store.pollDelay()).toBeNull();
  });

  it('drops a request the server no longer has', async () => {
    const { api, store } = setup();
    store.setResponder(true);
    api.listHelp.mockResolvedValue({ items: [req()], nextCursor: null });
    await store.refreshOpen();
    api.helpDetail.mockRejectedValue(Object.assign(new Error('nf'), { status: 404 }));
    await store.refreshOne('h1');
    expect(store.getSnapshot().open).toEqual([]);
  });
});
