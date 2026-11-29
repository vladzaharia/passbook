import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import { act, flush, req, setup } from './help-store.test-support.ts';

const card = { holder: null, passLabel: null, photoUrl: null };
const approved = (o: Partial<ScanHelpRequest> = {}) =>
  req({ state: 'approved', version: 2, grantExpiresAt: 50_000, ...o });
const raiseAct = (store: ReturnType<typeof setup>['store']) =>
  store.raise({ kind: 'approval', topic: 'act', act, idempotencyKey: 'r1' });

afterEach(() => vi.restoreAllMocks());

describe('help store redeem', () => {
  it('redeems once for a reconnect read, a doorbell and a poll', async () => {
    const { api, store } = setup();
    store.setResponder(true);
    await raiseAct(store);
    const a = approved();
    api.listHelp.mockResolvedValue({ items: [a], nextCursor: null });
    api.helpDetail.mockResolvedValue({ request: a, card });
    await Promise.all([store.refreshMine(), store.doorbell('h1', 'normal'), store.poll()]);
    await flush();
    expect(api.act).toHaveBeenCalledTimes(1);
  });

  it('never redeems a request that is not ours', async () => {
    const { api, store } = setup();
    store.setResponder(true);
    api.listHelp.mockResolvedValue({ items: [approved()], nextCursor: null });
    await store.refreshOpen();
    await store.stateChanged('h1');
    await flush();
    expect(api.act).not.toHaveBeenCalled();
    expect(api.undo).not.toHaveBeenCalled();
  });

  it('never redeems our request that has no hold, as after a reload', async () => {
    // Holds are memory-only (they carry pass data), so a reload leaves the approval unredeemed.
    const { api, store, onRedeemed } = setup();
    api.listHelp.mockResolvedValue({ items: [approved()], nextCursor: null });
    await store.refreshMine();
    await store.stateChanged('h1');
    await flush();
    expect(store.getSnapshot().mine).toHaveLength(1);
    expect(api.act).not.toHaveBeenCalled();
    expect(onRedeemed).not.toHaveBeenCalled();
  });

  it('redeems the held act of an old request with its own payload after a new scan', async () => {
    const { api, store, onRedeemed } = setup();
    await raiseAct(store);
    // A new scan raises another request, with its own act, before the first is granted.
    const next = { ...act, input: { code: 'B', method: 'camera' as const } };
    api.raiseHelp.mockResolvedValueOnce({ request: req({ id: 'h2' }), responders: 1 });
    await store.raise({ kind: 'approval', topic: 'act', act: next, idempotencyKey: 'r2' });
    api.helpDetail.mockResolvedValue({ request: approved(), card });
    await store.stateChanged('h1');
    await flush();
    expect(api.act).toHaveBeenCalledTimes(1);
    expect(api.act).toHaveBeenCalledWith({ ...act, approval: { requestId: 'h1' } });
    expect(onRedeemed).toHaveBeenCalledTimes(1);
    expect(onRedeemed).toHaveBeenCalledWith('h1', { redeemed: { kind: 'ok' } });
    expect(store.holds('h2')).toBe(true);
  });

  it.each(['denied', 'expired', 'cancelled'] as const)('%s clears the hold', async (state) => {
    const { api, store, onRedeemed } = setup();
    await raiseAct(store);
    api.helpDetail.mockResolvedValue({ request: req({ state, version: 2 }), card });
    await store.stateChanged('h1');
    expect(store.holds('h1')).toBe(false);
    expect(api.act).not.toHaveBeenCalled();
    expect(onRedeemed).not.toHaveBeenCalled();
  });

  it('fails a redeem on a non-network error and logs a code', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { api, store, onRedeemed } = setup();
    await raiseAct(store);
    const boom = new TypeError('bad shape');
    api.act.mockRejectedValue(boom);
    api.helpDetail.mockResolvedValue({ request: approved(), card });
    await store.stateChanged('h1');
    await flush();
    expect(onRedeemed).toHaveBeenCalledWith('h1', { failed: boom });
    expect(store.holds('h1')).toBe(false);
    expect(log).toHaveBeenCalledWith('help.redeem_failed', { id: 'h1', status: undefined });
    await store.stateChanged('h1');
    expect(api.act).toHaveBeenCalledTimes(1);
  });

  it('prunes a terminal entry once shown, and an entry past its expiry', async () => {
    const { api, store, tick } = setup();
    await raiseAct(store);
    api.helpDetail.mockResolvedValue({ request: req({ state: 'denied', version: 2 }), card });
    await store.stateChanged('h1');
    expect(store.getSnapshot().mine.map((r) => r.id)).toEqual(['h1']);
    await store.refreshOne('h1');
    expect(store.getSnapshot().mine).toEqual([]);

    api.raiseHelp.mockResolvedValueOnce({ request: req({ id: 'h3' }), responders: 1 });
    await store.raise({ kind: 'help', topic: 'scanner_help', idempotencyKey: 'r3' });
    expect(store.getSnapshot().mine).toHaveLength(1);
    tick(200_000);
    await store.refreshOne('h3');
    expect(store.getSnapshot().mine).toEqual([]);
  });
});
