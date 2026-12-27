import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';
import { toFail } from '../api/to-fail.ts';
import { createInputClaims } from '../input/claim.ts';
import { fixtureInput, fixtureOutcome, states } from '../machine/fixtures.test-support.ts';
import { fakeClock, fakeDeps, flush } from '../machine/store.test-support.ts';
import { createScanStore } from '../machine/store.ts';
import { createVisitController } from './visit-controller.ts';

const stop = new ApiError({ code: 'SCAN_PASS_CHANGED', status: 409 });
const review = { step: 'review', request: { attemptId: 'attempt' } };
const staff = { step: 'wait', attemptId: 'attempt' };
const grant = { step: 'continue', continuation: 'attempt' };
const tag = {
  uid: '04AABBCCDDEE01',
  tech: 'isodep',
  source: 'native',
  ndef: { type: 'U', value: 'https://passbook.mobile/t/synthetic' },
} as const;
function setup() {
  const clock = fakeClock();
  const f = fakeDeps(clock);
  const claims = createInputClaims({ origins: [], clock, ids: f.deps.ids });
  const api = {
    profileCustomer: vi.fn().mockResolvedValue({ step: 'stopped' }),
    profilePreflight: vi.fn().mockResolvedValue(review),
    presentationIntent: vi.fn().mockResolvedValue({ signature: 'signed' }),
    reservePresentation: vi.fn().mockResolvedValue({
      state: 'reserved',
      presentation: 'opaque',
      expiresAt: clock.now() + 15_000,
    }),
    presentationStatus: vi.fn(),
    redeemPresentation: vi.fn().mockResolvedValue(fixtureOutcome('ok')),
    cancelPresentation: vi.fn().mockResolvedValue({ state: 'cancelled' }),
  };
  const visit = createVisitController(api, claims, clock);
  const initial = states.ready();
  const decide = vi.fn();
  const store = createScanStore(
    { ...f.deps, toFail, visit, offline: { decide, identify: vi.fn() } },
    { ...initial, offline: { ...initial.offline, mode: 'list' } },
  );
  async function read(denied = true) {
    if (denied) f.api.act.mockRejectedValueOnce(stop);
    store.dispatch({ type: 'read', input: fixtureInput() });
    await flush();
  }
  return { api, visit, claims, clock, store, act: f.api.act, unsure: f.unsure, decide, read };
}
const start = {
  clientTs: 1000,
  actionId: 'auto',
  idempotencyKey: 'key',
  input: { method: 'nfc', tag },
} as const;
describe('one private visit', () => {
  it('does not open a late prompt or retry a proof in another staff session', async () => {
    const late = setup();
    late.act.mockRejectedValueOnce(stop);
    late.store.dispatch({ type: 'read', input: fixtureInput() });
    late.visit.invalidate();
    await flush();
    expect(late.api.profilePreflight).not.toHaveBeenCalled();
    late.store.dispose();
    const { store, visit, api, act, read } = setup();
    api.profilePreflight.mockResolvedValueOnce(staff).mockResolvedValueOnce(grant);
    await read();
    act.mockRejectedValueOnce(new TypeError('Reply lost.'));
    visit.respond('staff');
    visit.respond('matched');
    await flush();
    visit.invalidate();
    await store.retryUnsure();
    await flush();
    expect(act).toHaveBeenCalledTimes(2);
    store.dispose();
  });
  it('leaves the fast path at one request and never opens on unrelated errors', async () => {
    for (const fail of [false, true]) {
      const { read, api, act, store, visit } = setup();
      if (fail) act.mockRejectedValueOnce(new ApiError({ code: 'OTHER', status: 409 }));
      await read(false);
      expect(act).toHaveBeenCalledTimes(1);
      expect(api.profilePreflight).not.toHaveBeenCalled();
      expect(visit.active()).toBe(false);
      store.dispose();
    }
  });
  it('suppresses every other input and only submits after the exact private return and staff outcome', async () => {
    const { store, read, visit, act, api, claims } = setup();
    api.profilePreflight
      .mockResolvedValueOnce(review)
      .mockResolvedValueOnce(staff)
      .mockResolvedValueOnce(grant);
    await read();
    expect(visit.snapshot()).toEqual(review);
    const first = act.mock.calls[0]?.[0];
    expect(api.profilePreflight).toHaveBeenCalledWith(
      { actionId: 'auto', idempotencyKey: first?.idempotencyKey, input: first?.input },
      expect.any(AbortSignal),
    );
    expect(claims.route({ method: 'nfc', tag })).toBe(true);
    for (const method of ['wedge', 'camera'] as const)
      store.dispatch({ type: 'read', input: fixtureInput({ method, code: 'NEXT', sig: 'next' }) });
    store.dispatch({
      type: 'answer',
      key: first?.idempotencyKey ?? '',
      outcome: fixtureOutcome('ok'),
    });
    visit.respond('matched');
    expect(store.getSnapshot().state.loop.s).toBe('checking');
    expect(act).toHaveBeenCalledTimes(1);
    visit.respond('refresh');
    await flush();
    expect(visit.snapshot()?.step).toBe('staff');
    visit.respond('staff');
    expect(visit.snapshot()?.step).toBe('wait');
    visit.respond('matched');
    visit.respond('matched');
    await flush();
    expect(visit.snapshot()).toBeNull();
    expect(act).toHaveBeenCalledTimes(2);
    expect(act.mock.calls[1]?.[0]).toEqual({ ...first, continuation: 'attempt' });
    expect(store.getSnapshot().state.loop.s).toBe('verdict');
    store.dispose();
  });
  it.each(['hide', 'offline', 'back', 'idle', 'operator', 'unmount'])(
    'clears on %s and ignores a late response',
    async (cause) => {
      const { store, visit, api, act, clock, read, claims } = setup();
      await read();
      let answer: (step: typeof staff) => void = () => {};
      api.profilePreflight.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      visit.respond('refresh');
      if (cause === 'hide') store.dispatch({ type: 'visible', visible: false });
      if (cause === 'offline') store.dispatch({ type: 'online', online: false });
      if (cause === 'back') visit.cancel();
      if (cause === 'idle') clock.advance(90_000);
      if (cause === 'operator') claims.reset();
      if (cause === 'unmount') store.dispose();
      answer(staff);
      await flush();
      expect(visit.snapshot()).toBeNull();
      expect(act).toHaveBeenCalledTimes(1);
      expect(api.profileCustomer).toHaveBeenCalledExactlyOnceWith('attempt', {
        operation: 'cancel',
      });
      expect(claims.route({ method: 'nfc', tag })).toBe(false);
      store.dispose();
    },
  );
  it('rejects cross-attempt replies and cannot reauthorize a different operation', async () => {
    const { store, visit, api, read, act } = setup();
    api.profilePreflight
      .mockResolvedValueOnce(staff)
      .mockResolvedValueOnce({ ...grant, continuation: 'elsewhere' });
    await read();
    visit.respond('staff');
    visit.respond('matched');
    await flush();
    expect(visit.snapshot()?.step).toBe('desk');
    expect(act).toHaveBeenCalledTimes(1);
    visit.cancel();
    expect(visit.start({ ...start, amount: 1 }, vi.fn())).toBe(false);
    expect(visit.start({ ...start, direction: 'out' }, vi.fn())).toBe(false);
    expect(visit.start({ ...start, input: { method: 'manual', passId: 'id' } }, vi.fn())).toBe(
      false,
    );
    store.dispose();
  });
  it('retries a lost response only with the original proof, without an offline copy or a new check', async () => {
    const { act, store, read, visit, api, unsure, decide } = setup();
    api.profilePreflight.mockResolvedValueOnce(staff).mockResolvedValueOnce(grant);
    await read();
    act.mockRejectedValueOnce(new TypeError('Response interrupted.'));
    visit.respond('staff');
    visit.respond('matched');
    await flush();
    expect(store.getSnapshot().state.unsure).toHaveLength(1);
    expect(unsure.rows.size).toBe(0);
    expect(decide).not.toHaveBeenCalled();
    await store.retryUnsure();
    await flush();
    expect(act).toHaveBeenCalledTimes(3);
    expect(act.mock.calls[2]?.[0]).toEqual(act.mock.calls[1]?.[0]);
    expect(api.profilePreflight).toHaveBeenCalledTimes(2);
    store.dispose();
  });
  it.each([false, true])(
    'requires an explicit protected retap and checks card continuity (swapped %s)',
    async (swapped) => {
      const { api, claims, visit, store } = setup();
      api.profilePreflight
        .mockResolvedValueOnce({ step: 'retap' })
        .mockResolvedValueOnce(staff)
        .mockResolvedValueOnce(grant);
      const end = vi.fn();
      expect(visit.start(start, end)).toBe(true);
      await flush();
      expect(visit.snapshot()?.step).toBe('retap');
      visit.respond('retap');
      await flush();
      expect(visit.snapshot()?.step).toBe('tap');
      claims.route({ method: 'nfc', tag: swapped ? { ...tag, uid: '04AABBCCDDEE09' } : tag });
      await flush();
      if (swapped) {
        expect(visit.snapshot()?.step).toBe('desk');
        expect(api.reservePresentation).not.toHaveBeenCalled();
        expect(api.presentationStatus).not.toHaveBeenCalled();
        expect(end).not.toHaveBeenCalled();
        visit.cancel();
      } else {
        expect(api.reservePresentation).toHaveBeenCalledTimes(1);
        expect(api.profilePreflight.mock.calls[1]?.[0]).toEqual({
          actionId: start.actionId,
          idempotencyKey: start.idempotencyKey,
          input: { presentation: 'opaque' },
        });
        visit.respond('staff');
        visit.respond('matched');
        await flush();
        expect(end).toHaveBeenCalledExactlyOnceWith({
          continuation: 'attempt',
          presentation: 'opaque',
        });
      }
      store.dispose();
    },
  );
});
