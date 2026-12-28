import { expect, it } from 'vitest';
import { states } from '../machine/fixtures.test-support.ts';
import { flush } from '../machine/store.test-support.ts';
import { SCAN_TIMING } from '../timing.ts';
import { grant, review, setup, staff, tag } from './visit-test-fixtures.ts';

const check = {
  input: { code: 'member', method: 'camera' },
  actionId: 'check_in',
  idempotencyKey: '01900000-0000-7000-8000-000000000001',
  partyApproval: 'approval',
} as const;

it.each(['desk', 'cancel', 'mismatch', 'changed', 'expired', 'unmount'] as const)(
  'stops a protected group on %s without yielding approval or a fallback action',
  async (cause) => {
    const { api, visit, claims, store, clock, act } = setup();
    const controller = new AbortController();
    api.profilePreflight.mockResolvedValueOnce(review).mockResolvedValueOnce(staff);
    const proof = visit.startParty(check, controller.signal);
    await flush();
    expect(visit.snapshot()).toEqual(review);
    expect(claims.route({ method: 'nfc', tag })).toBe(true);
    if (cause === 'changed') visit.invalidate();
    else if (cause === 'expired') clock.advance(90_000);
    else if (cause === 'unmount') controller.abort();
    else if (cause === 'mismatch') {
      visit.respond('refresh');
      await flush();
      visit.respond('staff');
      visit.respond('mismatch');
    } else visit.respond(cause);
    expect(await proof).toBeNull();
    expect(visit.snapshot()).toBeNull();
    expect(visit.approval()).toBeNull();
    expect(visit.canOpenReset()).toBe(false);
    expect(claims.held()).toBe(false);
    expect(api.profileCustomer).toHaveBeenCalledExactlyOnceWith('attempt', { operation: 'cancel' });
    expect(act).not.toHaveBeenCalled();
    store.dispose();
  },
);

it.each([{ step: 'retap' }, { step: 'desk', attemptId: 'desk' }, grant])(
  'rejects a non-attended initial result $step',
  async (step) => {
    const { api, visit, claims, store } = setup();
    api.profilePreflight.mockResolvedValueOnce(step);
    expect(await visit.startParty(check, new AbortController().signal)).toBeNull();
    expect(visit.approval()).toBeNull();
    expect(visit.canOpenReset()).toBe(false);
    expect(api.presentationIntent).not.toHaveBeenCalled();
    expect(claims.held()).toBe(false);
    store.dispose();
  },
);

it.each([{ step: 'none' }, { step: 'continue', continuation: 'other-attempt' }])(
  'cannot switch to $step after a protected attempt was opened',
  async (step) => {
    const { api, visit, store } = setup();
    api.profilePreflight.mockResolvedValueOnce(staff).mockResolvedValueOnce(step);
    const proof = visit.startParty(check, new AbortController().signal);
    await flush();
    visit.respond('staff');
    visit.respond('matched');
    expect(await proof).toBeNull();
    expect(api.profileCustomer).toHaveBeenCalledExactlyOnceWith('attempt', { operation: 'cancel' });
    store.dispose();
  },
);

it('drops a late matched result when the original visit is gone', async () => {
  const { api, visit, store, claims } = setup();
  let resolve: (result: typeof grant) => void = () => {};
  api.profilePreflight.mockResolvedValueOnce(staff).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const proof = visit.startParty(check, new AbortController().signal);
  await flush();
  visit.respond('staff');
  visit.respond('matched');
  visit.invalidate();
  expect(await proof).toBeNull();
  resolve(grant);
  await flush();
  expect(visit.snapshot()).toBeNull();
  expect(claims.held()).toBe(false);
  store.dispose();
});

function member(partyReady: boolean) {
  const state = states.member();
  if (state.loop.s !== 'member') throw new Error('Expected member panel');
  return setup({
    ...state,
    loop: { ...state.loop, ...(partyReady ? { partyReady: true } : {}) },
  });
}

it('keeps the party selection alive during a matched review and dismisses it on Done', async () => {
  const { clock, store, visit, api, act } = member(true);
  await clock.advanceAsync(SCAN_TIMING.CARD_IDLE_CLEAR - 1);
  api.profilePreflight.mockResolvedValueOnce(staff).mockResolvedValueOnce(grant);
  const proof = visit.startParty(check, new AbortController().signal);
  await flush();
  await clock.advanceAsync(SCAN_TIMING.CARD_IDLE_CLEAR);
  expect(store.getSnapshot().state.loop.s).toBe('member');
  expect(visit.snapshot()?.step).toBe('staff');
  visit.respond('staff');
  visit.respond('matched');
  expect(await proof).toEqual({ continuation: 'attempt' });
  await clock.advanceAsync(1);
  expect(store.getSnapshot().state.loop.s).toBe('member');
  expect(api.profileCustomer).not.toHaveBeenCalled();
  expect(act).not.toHaveBeenCalled();
  store.dispatch({ type: 'dismiss' });
  expect(store.getSnapshot().state.loop.s).toBe('ready');
  store.dispose();
});

it('ends an abandoned party at the private deadline and rearms member clearance', async () => {
  const { clock, store, visit, api, claims, act } = member(true);
  const proof = visit.startParty(check, new AbortController().signal);
  await flush();
  await clock.advanceAsync(90_000);
  expect(await proof).toBeNull();
  expect(api.profileCustomer).toHaveBeenCalledExactlyOnceWith('attempt', { operation: 'cancel' });
  expect(claims.held()).toBe(false);
  expect(act).not.toHaveBeenCalled();
  await clock.advanceAsync(SCAN_TIMING.CARD_IDLE_CLEAR);
  expect(store.getSnapshot().state.loop.s).toBe('ready');
  store.dispose();
});

it.each([true, false])(
  'clears an idle member independently of party eligibility %s',
  async (partyReady) => {
    const { clock, store } = member(partyReady);
    await clock.advanceAsync(SCAN_TIMING.CARD_IDLE_CLEAR);
    expect(store.getSnapshot().state.loop.s).toBe('ready');
    store.dispose();
  },
);
