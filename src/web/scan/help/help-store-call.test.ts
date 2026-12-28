import { afterEach, describe, expect, it, vi } from 'vitest';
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

describe('Call manager: retries, cancel, expiry, notes', () => {
  afterEach(() => vi.useRealTimers());
  const lost = () => new ScanApiError({ status: 0, code: 'network' });

  it('keeps the key across a lost response and mints a new one after a refusal', async () => {
    const { api, store } = setup();
    api.raiseHelp.mockRejectedValueOnce(lost());
    await expect(store.raiseScannerHelp()).rejects.toBeInstanceOf(ScanApiError);
    api.raiseHelp.mockRejectedValueOnce(new ScanApiError({ status: 403, code: 'HELP_FORBIDDEN' }));
    await expect(store.raiseScannerHelp()).rejects.toBeInstanceOf(ScanApiError);
    api.raiseHelp.mockResolvedValue({ request: call(), responders: 1 } as never);
    await store.raiseScannerHelp();
    const keys = api.raiseHelp.mock.calls.map((c) => c[0]?.idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('cancel during an in-flight raise waits for it, then cancels', async () => {
    const { api, store } = setup();
    let land: (v: never) => void = () => undefined;
    api.raiseHelp.mockReturnValue(new Promise((r) => (land = r as never)));
    const raising = store.raiseScannerHelp();
    const cancelling = store.cancelScannerHelp();
    await Promise.resolve();
    expect(api.cancelHelp).not.toHaveBeenCalled();
    api.cancelHelp.mockResolvedValue(call({ state: 'cancelled', version: 1 }) as never);
    land({ request: call(), responders: 1 } as never);
    await raising;
    await cancelling;
    expect(api.cancelHelp).toHaveBeenCalledWith('c1');
    expect(store.getSnapshot().scannerHelp).toEqual({ s: 'cancelled' });
  });

  it('shows expiry at expiresAt without another change, and not after dispose', async () => {
    vi.useFakeTimers();
    const { api, store, tick } = setup();
    api.raiseHelp.mockResolvedValue({ request: call({ expiresAt: 5000 }), responders: 1 } as never);
    const seen = vi.fn();
    store.subscribe(seen);
    await store.raiseScannerHelp();
    seen.mockClear();
    tick(4000);
    vi.advanceTimersByTime(3000);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().scannerHelp.s).toBe('expired');
    store.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads a 404 as expired, and does not cancel what is not live', async () => {
    const { api, store } = setup();
    api.raiseHelp.mockResolvedValue({ request: call(), responders: 1 } as never);
    await store.raiseScannerHelp();
    api.helpDetail.mockRejectedValue(new ScanApiError({ status: 404, code: 'not_found' }));
    await store.stateChanged('c1');
    expect(store.getSnapshot().scannerHelp).toEqual({ s: 'expired' });
    await store.cancelScannerHelp();
    expect(api.cancelHelp).not.toHaveBeenCalled();
  });

  it('logs a read failure that is not a 404 or a network error', async () => {
    const { api, store } = setup();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    api.helpDetail.mockRejectedValue(new ScanApiError({ status: 500, code: 'server' }));
    await store.stateChanged('h1');
    api.helpDetail.mockRejectedValue(lost());
    await store.stateChanged('h1');
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('scan.help.read_failed', { status: 500 });
    log.mockRestore();
  });

  it('adds a note to the live call, and none when there is no call', async () => {
    const { api, store } = setup();
    await store.addScannerHelpNote('jam');
    expect(api.addHelpNote).not.toHaveBeenCalled();
    api.raiseHelp.mockResolvedValue({ request: call(), responders: 1 } as never);
    await store.raiseScannerHelp();
    await store.addScannerHelpNote('jam');
    expect(api.addHelpNote).toHaveBeenCalledWith('c1', {
      body: 'jam',
      idempotencyKey: expect.any(String),
    });
    expect(api.helpDetail).toHaveBeenCalledWith('c1', expect.anything());
  });

  it('keeps one key per note until it lands or is refused for good', async () => {
    const { api, store } = setup();
    api.raiseHelp.mockResolvedValue({ request: call(), responders: 1 } as never);
    await store.raiseScannerHelp();
    const keyOf = (n: number) =>
      (api.addHelpNote.mock.calls as unknown as [string, { idempotencyKey?: string }][])[n]?.[1]
        ?.idempotencyKey;
    api.addHelpNote.mockRejectedValueOnce(new ScanApiError({ status: 0, code: 'network' }));
    await expect(store.addScannerHelpNote('jam')).rejects.toBeInstanceOf(ScanApiError);
    await store.addScannerHelpNote('jam');
    expect(keyOf(1)).toBe(keyOf(0));
    await store.addScannerHelpNote('jam');
    expect(keyOf(2)).not.toBe(keyOf(1));
    api.addHelpNote.mockRejectedValueOnce(new ScanApiError({ status: 403, code: 'HELP_CLOSED' }));
    await expect(store.addScannerHelpNote('again')).rejects.toBeInstanceOf(ScanApiError);
    await store.addScannerHelpNote('again');
    expect(keyOf(4)).not.toBe(keyOf(3));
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

it('exchanges an opaque referral once, retains its key across a lost response and keeps it out of snapshots', async () => {
  const { api, store } = setup();
  const referral = { dispatchRef: 'A'.repeat(43), expiresAt: 100000 };
  api.exchangeProfileReferral.mockRejectedValueOnce(
    new ScanApiError({ status: 0, code: 'network' }),
  );
  await expect(store.raiseScannerHelp({ referral })).rejects.toBeInstanceOf(ScanApiError);
  api.exchangeProfileReferral.mockResolvedValueOnce({
    request: call(),
    responders: 0,
    reachable: false,
  } as never);
  await store.raiseScannerHelp({ referral });
  const bodies = api.exchangeProfileReferral.mock.calls.map((c) => c[0]);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(api.raiseHelp).not.toHaveBeenCalled();
  expect(store.getSnapshot().scannerHelp).toEqual({ s: 'none' });
  expect(JSON.stringify(store.getSnapshot())).not.toContain(referral.dispatchRef);
});
it('never exchanges a prior visit when another customer calls for help', async () => {
  const { api, store } = setup();
  const referral = { dispatchRef: 'B'.repeat(43), expiresAt: 100000 };
  api.exchangeProfileReferral.mockRejectedValueOnce(
    new ScanApiError({ status: 0, code: 'network' }),
  );
  await expect(store.raiseScannerHelp({ referral })).rejects.toBeInstanceOf(ScanApiError);
  api.raiseHelp.mockResolvedValue({ request: call(), responders: 1 } as never);
  await store.raiseScannerHelp();
  expect(api.exchangeProfileReferral).toHaveBeenCalledTimes(1);
  expect(api.raiseHelp).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(api.raiseHelp.mock.calls)).not.toContain(referral.dispatchRef);
});
it('releases the pending referral after an uncertain private help call', async () => {
  const { api, store } = setup();
  const referral = { dispatchRef: 'C'.repeat(43), expiresAt: 100000 };
  api.exchangeProfileReferral.mockRejectedValueOnce(
    new ScanApiError({ status: 0, code: 'network' }),
  );
  await expect(store.raiseScannerHelp({ referral })).rejects.toBeInstanceOf(ScanApiError);
  api.cancelProfileReferral.mockResolvedValueOnce({ cancelled: true });
  await store.cancelScannerHelp();
  await store.cancelScannerHelp();
  expect(api.cancelProfileReferral).toHaveBeenCalledExactlyOnceWith({
    dispatchRef: referral.dispatchRef,
  });
  expect(api.raiseHelp).not.toHaveBeenCalled();
});
