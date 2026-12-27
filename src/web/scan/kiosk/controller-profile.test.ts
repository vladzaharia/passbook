import { describe, expect, it, vi } from 'vitest';
import type { ProfilePreflightResult } from '../../../shared/contracts/scan-profile-checks.ts';
import { ScanApiError } from '../api/scan-api.ts';
import { createKioskController } from './controller.ts';
import { CONFIG, T0 } from './fixtures.test-support.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';
import { KIOSK_TIMING } from './timing.ts';

const receipt = { screen: 'welcome', card: { band: 'in' }, receiptOffer: true } as const;
const refused = new ScanApiError({
  status: 409,
  code: 'PROFILE_REVIEW_REQUIRED',
  detail: 'Review required',
});
const review: ProfilePreflightResult = {
  step: 'review',
  request: {
    attemptId: 'attempt',
    termsDigest: 'A'.repeat(43),
    recipient: 'Arc',
    audience: 'Front desk',
    required: true,
    purpose: 'day_pass_eligibility',
    askAt: 'first_scan',
    outputs: ['full_name'],
    use: 'once',
    history: 'none',
    updates: 'reauthorize',
    durationSeconds: 120,
    retention: 'Until checkout',
    expiresAt: T0 + 60000,
  },
};

function start() {
  const clock = fakeClock(T0);
  const server = fakeKioskServer({ 'POST /scan': () => ({ screen: 'welcome' }) });
  const profilePreflight = vi.fn<typeof server.api.profilePreflight>().mockResolvedValue(review);
  const profileCustomer = vi
    .fn<typeof server.api.profileCustomer>()
    .mockResolvedValue({ step: 'stopped' });
  const scan = vi.fn<typeof server.api.scan>().mockRejectedValue(refused);
  const controller = createKioskController({
    clock,
    scannerId: 'lobby',
    api: { ...server.api, profilePreflight, profileCustomer, scan },
    newId: () => '01900000-0000-7000-8000-000000000001',
  });
  controller.dispatch({ type: 'config', config: { ...CONFIG, mode: 'test' } });
  return { controller, clock, profileCustomer, profilePreflight, scan };
}

describe('a private Lobby visit', () => {
  it('freezes other inputs during preflight and review and never replays the refused credential', async () => {
    const f = start();
    f.controller.read('private-ticket-code', 'camera');
    f.controller.read('next', 'hid');
    f.controller.dispatch({ type: 'open', to: 'staff' });
    expect(f.controller.getState().screen).toMatchObject({ s: 'profile', step: 'checking' });
    await f.clock.advance(0);
    expect(f.controller.getState().screen).toMatchObject({
      s: 'profile',
      step: 'review',
      request: review.request,
    });
    f.controller.read('next', 'nfc');
    f.controller.dispatch({ type: 'open', to: 'walkin' });
    f.controller.dispatch({ type: 'staffPin', pin: '0123' });
    f.controller.dispatch({
      type: 'view',
      epoch: f.controller.getState().epoch,
      source: 'pass',
      view: { screen: 'welcome' },
    });
    expect(f.profilePreflight).toHaveBeenCalledTimes(1);
    expect(f.scan).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.controller.getState())).not.toContain('private-ticket-code');
    expect(f.controller.getState().screen).toMatchObject({ s: 'profile', step: 'review' });
    f.controller.dispatch({
      type: 'profileFinish',
      epoch: f.controller.getState().epoch,
      result: 'desk',
    });
    expect(f.controller.getState()).toMatchObject({
      screen: { s: 'view', view: { screen: 'see_desk' } },
      lastRefusal: null,
    });
    expect(f.controller.askAdmit()).toBe(false);
    f.controller.stop();
  });

  it('scans an ordinary ticket with the same operation, but never promotes a refused response', async () => {
    const f = start();
    f.profilePreflight.mockResolvedValueOnce({ step: 'desk' });
    f.scan.mockResolvedValueOnce({ screen: 'welcome' });
    f.controller.read('card', 'hid');
    await f.clock.advance(0);
    expect(f.profilePreflight).not.toHaveBeenCalled();
    expect(f.scan).toHaveBeenCalledWith(
      { code: 'card', method: 'hid', scanId: '01900000-0000-7000-8000-000000000001' },
      expect.objectContaining({ retry: false }),
    );
    f.controller.read('second', 'hid');
    await f.clock.advance(0);
    expect(f.scan).toHaveBeenCalledTimes(2);
    expect(f.profilePreflight).toHaveBeenCalledWith(
      {
        input: { code: 'second', method: 'wedge' },
        actionId: 'auto',
        idempotencyKey: '01900000-0000-7000-8000-000000000001',
      },
      expect.any(AbortSignal),
    );
    expect(f.controller.getState().screen).toMatchObject({
      s: 'view',
      view: { screen: 'see_desk' },
    });
    expect(f.controller.askAdmit()).toBe(false);
    f.controller.stop();
  });

  it.each(['back', 'hidden', 'offline', 'idle', 'reconfigured', 'paused'] as const)(
    'wipes a pending private review on %s',
    async (reason) => {
      const f = start();
      f.controller.read('card', 'camera');
      await f.clock.advance(0);
      const epoch = f.controller.getState().epoch;
      if (reason === 'back')
        f.controller.dispatch({ type: 'profileFinish', epoch, result: 'cancel' });
      if (reason === 'hidden') f.controller.hide();
      if (reason === 'offline') f.controller.dispatch({ type: 'net', online: false });
      if (reason === 'idle') await f.clock.advance(CONFIG.idle.resetS * 1000);
      if (reason === 'reconfigured')
        f.controller.dispatch({
          type: 'config',
          config: { ...CONFIG, mode: 'test', configEpoch: 2 },
        });
      if (reason === 'paused') f.controller.dispatch({ type: 'halt', halt: 'paused' });
      expect(f.controller.getState().screen).toEqual({ s: 'home' });
      expect(f.profileCustomer).toHaveBeenCalledExactlyOnceWith('attempt', { operation: 'cancel' });
      f.controller.dispatch({ type: 'profileFinish', epoch, result: 'refresh' });
      expect(f.controller.getState().screen).toEqual({ s: 'home' });
      f.controller.stop();
    },
  );

  it('cancels a late question without returning to the old scan or showing it to the next visitor', async () => {
    const f = start();
    let resolve: (v: ProfilePreflightResult) => void = () => {};
    f.profilePreflight.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    f.controller.read('first', 'camera');
    await f.clock.advance(0);
    f.controller.hide();
    f.controller.dispatch({ type: 'open', to: 'lookup', kind: 'email' });
    resolve(review);
    await f.clock.advance(0);
    expect(f.profileCustomer).toHaveBeenCalledExactlyOnceWith('attempt', { operation: 'cancel' });
    expect(f.controller.getState().screen).toMatchObject({ s: 'lookup', value: '' });
    expect(f.scan).toHaveBeenCalledTimes(1);
    f.controller.stop();
  });

  it('never preflights other failures or replays an act after the protected pass disappears', async () => {
    const f = start();
    f.scan.mockRejectedValueOnce(
      new ScanApiError({ status: 409, code: 'SCAN_PASS_CHANGED', detail: 'Changed' }),
    );
    f.controller.read('unknown', 'camera');
    await f.clock.advance(0);
    expect(f.profilePreflight).not.toHaveBeenCalled();
    f.profilePreflight.mockResolvedValueOnce({ step: 'none' });
    f.controller.read('protected', 'hid');
    await f.clock.advance(0);
    expect(f.scan).toHaveBeenCalledTimes(2);
    expect(f.controller.getState().screen).toMatchObject({
      s: 'view',
      view: { screen: 'see_desk' },
    });
    f.controller.stop();
  });

  it('clears an unclaimed offer on disconnect before another visitor starts', async () => {
    const f = start();
    f.scan.mockResolvedValueOnce(receipt);
    f.controller.read('pass', 'camera');
    await f.clock.advance(0);
    const epoch = f.controller.getState().epoch;
    f.controller.dispatch({ type: 'net', online: false });
    f.controller.dispatch({ type: 'net', online: true });
    f.controller.dispatch({ type: 'receiptOffer', epoch });
    expect(f.controller.getState().screen).toEqual({ s: 'home' });
    f.controller.stop();
  });

  it('removes the private QR on the next scan without sharing the offer again', async () => {
    const f = start();
    f.scan.mockResolvedValueOnce(receipt).mockResolvedValueOnce({ screen: 'welcome' });
    f.controller.read('first', 'camera');
    await f.clock.advance(0);
    const epoch = f.controller.getState().epoch;
    f.controller.dispatch({ type: 'receiptOffer', epoch });
    f.controller.read('next', 'hid');
    await f.clock.advance(0);
    expect(f.scan).toHaveBeenCalledTimes(2);
    expect(f.controller.getState().screen).toMatchObject({
      s: 'view',
      view: { screen: 'welcome' },
    });
    expect(JSON.stringify(f.controller.getState())).not.toContain('receiptOffer');
    f.controller.dispatch({ type: 'receiptOffer', epoch });
    expect(f.controller.getState().screen.s).toBe('view');
    f.controller.stop();
  });

  it('leaves the original welcome timeout intact without a voluntary action', async () => {
    const f = start();
    f.scan.mockResolvedValueOnce(receipt);
    f.controller.read('first', 'camera');
    await f.clock.advance(0);
    const epoch = f.controller.getState().epoch;
    await f.clock.advance(KIOSK_TIMING.OK_HOLD);
    f.controller.dispatch({ type: 'receiptOffer', epoch });
    expect(f.controller.getState().screen).toEqual({ s: 'home' });
    f.controller.stop();
  });

  it('pins a deliberate receipt to the original arrival and rejects a stale offer', async () => {
    const f = start();
    f.scan.mockResolvedValueOnce(receipt);
    f.controller.read('first', 'camera');
    await f.clock.advance(0);
    const epoch = f.controller.getState().epoch;
    await f.clock.advance(KIOSK_TIMING.OK_HOLD - 1);
    f.controller.dispatch({ type: 'receiptOffer', epoch });
    expect(f.controller.getState().screen).toEqual({
      s: 'profile',
      step: 'receipt',
      until: T0 + KIOSK_TIMING.RECEIPT_HOLD,
    });
    await f.clock.advance(KIOSK_TIMING.RECEIPT_HOLD - KIOSK_TIMING.OK_HOLD + 1);
    expect(f.controller.getState().screen).toEqual({ s: 'home' });
    f.controller.dispatch({ type: 'receiptOffer', epoch });
    expect(f.controller.getState().screen).toEqual({ s: 'home' });
    expect(f.profilePreflight).not.toHaveBeenCalled();
    f.controller.stop();
  });
});
