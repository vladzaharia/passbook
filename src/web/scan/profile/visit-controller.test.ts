import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';
import { fixtureInput, fixtureOutcome } from '../machine/fixtures.test-support.ts';
import { flush } from '../machine/store.test-support.ts';
import { SCAN_TIMING } from '../timing.ts';
import { grant, review, setup, staff, start, stop, tag } from './visit-test-fixtures.ts';

describe('one private visit', () => {
  it('offers the manager after an anonymous decline without submitting an act', async () => {
    const { store, read, visit, act } = setup();
    await read();
    expect(visit.snapshot()?.step).toBe('review');
    visit.respond('desk');
    expect(visit.snapshot()?.step).toBe('desk');
    expect(visit.approval()?.start()?.kind).toBe('profile');
    expect(act).toHaveBeenCalledTimes(1);
    visit.cancel();
    store.dispose();
  });
  it('keeps the original lookup deadline from resubmitting the scan during desk review', async () => {
    const { store, read, visit, act, clock, decide, unsure } = setup();
    await read();
    visit.respond('desk');
    const approval = visit.approval();
    expect(approval?.start()?.kind).toBe('profile');
    expect(
      approval?.approved({
        overrideId: 'override',
        actionId: 'check_in',
        expiresAt: clock.now() + 60_000,
      }),
    ).toBe(true);
    expect(approval?.confirmCode(vi.fn())).toBe(true);
    approval?.claims.route({ method: 'wedge', code: fixtureInput().code ?? '' });
    await clock.advanceAsync(SCAN_TIMING.LOOKUP_TIMEOUT + SCAN_TIMING.UNSURE_RETRY_EVERY);
    expect(decide).not.toHaveBeenCalled();
    expect(unsure.rows.size).toBe(0);
    expect(store.getSnapshot().state.unsure).toEqual([]);
    expect(act).toHaveBeenCalledTimes(1);
    act.mockImplementationOnce(() => new Promise(() => {}));
    approval?.complete({ step: 'continue', continuation: 'skip' });
    await clock.advanceAsync(SCAN_TIMING.LOOKUP_TIMEOUT - 1);
    expect(store.getSnapshot().state.loop.s).toBe('checking');
    expect(act.mock.calls[1]?.[0]).toEqual({
      ...act.mock.calls[0]?.[0],
      actionId: 'check_in',
      continuation: 'skip',
    });
    await clock.advanceAsync(1);
    expect(store.getSnapshot().state.unsure).toHaveLength(1);
    expect(decide).not.toHaveBeenCalled();
    await store.retryUnsure();
    await flush();
    expect(act.mock.calls[2]?.[0]).toMatchObject({
      actionId: 'check_in',
      continuation: 'skip',
      idempotencyKey: act.mock.calls[0]?.[0].idempotencyKey,
    });
    store.dispose();
  });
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
  it('reports only a stable code when the server cannot confirm release', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { store, visit, api, read, claims } = setup();
    try {
      await read();
      api.profileCustomer.mockRejectedValueOnce(new Error('private visit'));
      visit.cancel();
      await flush();
      expect(visit.snapshot()).toBeNull();
      expect(claims.route({ method: 'nfc', tag })).toBe(false);
      expect(report.mock.calls).toEqual([['scan.profile_cancel_failed']]);
    } finally {
      report.mockRestore();
      store.dispose();
    }
  });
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
it('binds an approved reset to a fresh same-card tap and resumes once', async () => {
  const { api, claims, visit, store } = setup();
  api.profilePreflight.mockResolvedValueOnce({ step: 'desk' });
  const end = vi.fn();
  expect(visit.start(start, end)).toBe(true);
  await flush();
  expect(visit.canOpenReset()).toBe(true);
  visit.openReset();
  await flush();
  expect(visit.snapshot()?.step).toBe('tap');
  claims.route({ method: 'nfc', tag });
  await flush();
  expect(api.bindProfileResetTarget).toHaveBeenCalledWith(
    { presentation: 'opaque', actionId: 'auto', idempotencyKey: 'key' },
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(visit.snapshot()).toEqual({ step: 'reset', invitationId: 'reset', actionId: 'check_in' });
  visit.finishReset({ step: 'continue', continuation: 'reset' });
  expect(end).toHaveBeenCalledExactlyOnceWith({
    continuation: 'reset',
    presentation: 'opaque',
    actionId: 'check_in',
  });
  visit.finishReset({ step: 'continue', continuation: 'reset' });
  expect(end).toHaveBeenCalledTimes(1);
  store.dispose();
});
it('ends a failed reset binding without reusing its presentation or operation', async () => {
  const { api, claims, visit, store } = setup();
  api.profilePreflight.mockResolvedValueOnce({ step: 'desk' });
  api.bindProfileResetTarget.mockRejectedValueOnce(new Error('Request unavailable'));
  const end = vi.fn();
  expect(visit.start(start, end)).toBe(true);
  await flush();
  visit.openReset();
  await flush();
  claims.route({ method: 'nfc', tag });
  await flush();
  expect(visit.snapshot()).toEqual({ step: 'desk', resetUnavailable: true });
  expect(visit.canOpenReset()).toBe(false);
  expect(api.cancelPresentation).toHaveBeenCalledWith('opaque');
  visit.cancel();
  expect(end).toHaveBeenCalledExactlyOnceWith(null);
  store.dispose();
});
it('prepares one private manager referral only after handback, and releases it on dismissal', async () => {
  const { visit, read, api, store } = setup();
  await read();
  expect(api.prepareProfileReferral).not.toHaveBeenCalled();
  visit.respond('desk');
  const first = await visit.referral();
  expect(first).toMatchObject({ dispatchRef: 'private' });
  expect(await visit.referral()).toEqual(first);
  expect(api.prepareProfileReferral).toHaveBeenCalledTimes(1);
  expect(visit.snapshot()).toEqual({ step: 'desk' });
  visit.cancel();
  expect(api.cancelProfileReferral).toHaveBeenCalledWith({ dispatchRef: 'private' });
  expect(visit.referral()).toBeNull();
  store.dispose();
});

it('drops a delayed manager locator and never transfers it to another visit', async () => {
  const { visit, read, api, store, clock } = setup();
  await read();
  visit.respond('desk');
  let complete!: (o: object) => void;
  api.prepareProfileReferral.mockReturnValueOnce(
    new Promise<object>((resolve) => {
      complete = resolve;
    }),
  );
  const result = visit.referral();
  visit.invalidate();
  complete({ dispatchRef: 'stale', expiresAt: clock.now() + 2000 });
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(api.cancelProfileReferral).toHaveBeenCalledWith({ dispatchRef: 'stale' });
  expect(visit.snapshot()).toBeNull();
  store.dispose();
});

it('keeps the visit key across an uncertain mint and rejects expired dispatch', async () => {
  const { visit, read, api, store, clock } = setup();
  await read();
  visit.respond('desk');
  api.prepareProfileReferral.mockRejectedValueOnce(new TypeError('Network failure'));
  await expect(visit.referral()).rejects.toBeInstanceOf(TypeError);
  api.prepareProfileReferral.mockResolvedValueOnce({ dispatchRef: 'gone', expiresAt: clock.now() });
  await expect(visit.referral()).rejects.toMatchObject({ name: 'AbortError' });
  expect(api.prepareProfileReferral.mock.calls[1]?.[1]).toEqual(
    api.prepareProfileReferral.mock.calls[0]?.[1],
  );
  expect(api.cancelProfileReferral).toHaveBeenCalledWith({ dispatchRef: 'gone' });
  store.dispose();
});
it('calls from the desk for an earlier refusal without exposing the attempt in the panel', async () => {
  const { visit, read, api, store } = setup();
  api.profilePreflight.mockResolvedValueOnce({ step: 'desk', attemptId: 'private-attempt' });
  await read();
  expect(visit.snapshot()).toEqual({ step: 'desk' });
  expect(api.profileCustomer).not.toHaveBeenCalled();
  await visit.referral();
  expect(api.prepareProfileReferral.mock.calls[0]?.[0]).toBe('private-attempt');
  visit.cancel();
  store.dispose();
});
