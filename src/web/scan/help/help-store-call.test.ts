import { describe, expect, it } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import { flush, req, setup } from './help-store.test-support.ts';

const call = (o = {}) => req({ id: 'c1', kind: 'help', topic: 'scanner_help', ...o });

describe('Call manager', () => {
  it('goes waiting, claimed with the name, then handled', async () => {
    const { api, store } = setup();
    api.raiseHelp.mockResolvedValue({
      request: call(),
      responders: 1,
      needsLevel: 'normal',
    } as never);
    await store.raiseScannerHelp({ note: 'jam' });
    expect(api.raiseHelp).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'help', topic: 'scanner_help', note: 'jam' }),
    );
    expect(store.getSnapshot().scannerHelp).toEqual({ s: 'waiting' });
    api.helpDetail.mockResolvedValue({
      request: call({ state: 'claimed', version: 1, comingName: 'Sam K' }),
      card: { holder: null, passLabel: null, photoUrl: null },
    } as never);
    await store.stateChanged('c1');
    expect(store.getSnapshot().scannerHelp).toEqual({ s: 'claimed', name: 'Sam K' });
    api.helpDetail.mockResolvedValue({
      request: call({ state: 'approved', version: 2 }),
      card: { holder: null, passLabel: null, photoUrl: null },
    } as never);
    await store.stateChanged('c1');
    expect(store.getSnapshot().scannerHelp).toEqual({ s: 'handled' });
  });

  it('says none when no responder is reachable', async () => {
    const { api, store } = setup();
    api.raiseHelp.mockResolvedValue({ request: call(), responders: 0, reachable: false } as never);
    await store.raiseScannerHelp();
    expect(store.getSnapshot().scannerHelp).toEqual({ s: 'none' });
    expect(store.getSnapshot().lastReachable).toBe(false);
  });

  it('cancels, and a double tap joins one request', async () => {
    const { api, store } = setup();
    api.raiseHelp.mockResolvedValue({ request: call(), responders: 1 } as never);
    const [a, b] = await Promise.all([store.raiseScannerHelp(), store.raiseScannerHelp()]);
    expect(a.id).toBe(b.id);
    await store.raiseScannerHelp();
    expect(api.raiseHelp).toHaveBeenCalledTimes(1);
    api.cancelHelp.mockResolvedValue(call({ state: 'cancelled', version: 1 }) as never);
    await store.cancelScannerHelp();
    expect(store.getSnapshot().scannerHelp).toEqual({ s: 'cancelled' });
  });

  it('expires when the request lapses', async () => {
    const { api, store, tick } = setup();
    api.raiseHelp.mockResolvedValue({ request: call({ expiresAt: 5000 }), responders: 1 } as never);
    await store.raiseScannerHelp();
    tick(10_000);
    await store.refreshMine();
    await flush();
    expect(store.getSnapshot().scannerHelp.s).toBe('expired');
  });
});

describe('help store: inbox, receipts, step-up', () => {
  it('reads the detail after the ring', async () => {
    const { api, store } = setup();
    store.setResponder(true);
    api.listHelp.mockResolvedValue({ items: [req()], nextCursor: null });
    await store.doorbell('h1', 'normal');
    expect(api.helpDetail).toHaveBeenCalledWith('h1', expect.anything());
    expect(store.getSnapshot().details.h1).toBeDefined();
  });

  it('reads receipts newest first on a doorbell and drops one', async () => {
    const { api, store } = setup();
    const r = (id: string, at: number) => ({ id, at }) as never;
    api.approvalReceipts.mockResolvedValue({ items: [r('a', 1), r('b', 9)] });
    await store.refreshReceipts();
    expect(store.getSnapshot().receipts.map((x) => x.id)).toEqual(['b', 'a']);
    store.dropReceipt('b');
    expect(store.getSnapshot().receipts.map((x) => x.id)).toEqual(['a']);
  });

  const refusal = (stepUp: boolean) =>
    new ScanApiError({
      status: 403,
      code: 'APPROVAL_LEVEL',
      approval: { required: 'pin', have: 'badge', stepUp },
    } as never);
  const body = { outcome: 'approved', version: 1, idempotencyKey: 'k' } as never;

  it('retries a refused decision once with the step-up', async () => {
    const { api, store, stepUp } = setup();
    stepUp.mockResolvedValue({ pin: '1234' } as never);
    api.resolveHelp.mockRejectedValueOnce(refusal(true));
    await store.resolve('h1', body);
    expect(stepUp).toHaveBeenCalledWith({ required: 'pin', have: 'badge' });
    expect(api.resolveHelp).toHaveBeenCalledTimes(2);
    const calls = api.resolveHelp.mock.calls as unknown as unknown[][];
    expect(calls[1]?.[1]).toMatchObject({ stepUp: { pin: '1234' } });
  });

  it('does not ask when stepUp is false or the tray is dismissed', async () => {
    const { api, store, stepUp } = setup();
    api.resolveHelp.mockRejectedValueOnce(refusal(false));
    await expect(store.resolve('h1', body)).rejects.toBeInstanceOf(ScanApiError);
    expect(stepUp).not.toHaveBeenCalled();
    stepUp.mockResolvedValue(null as never);
    api.resolveHelp.mockRejectedValueOnce(refusal(true));
    await expect(store.resolve('h1', body)).rejects.toBeInstanceOf(ScanApiError);
    expect(api.resolveHelp).toHaveBeenCalledTimes(2);
  });
});
