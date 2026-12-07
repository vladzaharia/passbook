import { describe, expect, it, vi } from 'vitest';
import { createRunner } from './commands.ts';
import { fixtureOutcome, fixtureState } from './fixtures.test-support.ts';
import { fakeClock, fakeDeps, flush } from './store.test-support.ts';

const sealed = { kid: 'kid', epk: 'e', iv: 'i', ct: 'c' };

describe('an unsure row hydrated after a reload', () => {
  it('is re-sent through /batch under its own key, not through act', async () => {
    const clock = fakeClock();
    const { deps, api, unsure } = fakeDeps(clock);
    const entry = {
      key: 'k-hydrated',
      sig: 's:k-hydrated',
      draft: { actionId: 'auto', amount: null },
      at: clock.now() - 1000,
      state: 'retrying' as const,
    };
    await unsure.put({
      entry,
      scannerId: 'scanner-1',
      input: { method: 'camera' },
      sealed,
      direction: 'out',
    });
    const resend = vi.fn(async () => fixtureOutcome('ok'));
    const dispatch = vi.fn();
    const host = {
      state: () => fixtureState({ unsure: [entry], online: true }),
      dispatch,
      beat: () => undefined,
    };
    const runner = createRunner({ ...deps, api: { ...api, resend } }, host);
    await runner.retryUnsure();
    await flush();
    expect(resend).toHaveBeenCalledWith(
      { key: 'k-hydrated', sealed, method: 'camera', clientTs: entry.at, direction: 'out' },
      expect.anything(),
    );
    expect(api.act).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'answer', key: 'k-hydrated' }),
    );
  });

  it('a check-in from Look up keeps its origin through the row and a reload', async () => {
    const clock = fakeClock();
    const { deps, api, unsure } = fakeDeps(clock);
    const entry = {
      key: 'k-origin',
      sig: 's:k-origin',
      draft: { actionId: 'auto', amount: null },
      at: clock.now() - 1000,
      state: 'retrying' as const,
    };
    const dispatch = vi.fn();
    const host = {
      state: () => fixtureState({ unsure: [entry], online: true }),
      dispatch,
      beat: () => undefined,
    };
    const first = createRunner(deps, host);
    first.run([
      { c: 'identify.checkin', key: 'k-origin', passId: 'P1', identifyId: 'idn-9' } as never,
      { c: 'unsure.keep', entry } as never,
    ]);
    await flush();
    expect((await unsure.all())[0]?.origin).toEqual({ identifyId: 'idn-9' });
    // A reload: a fresh runner, the row read back from the store.
    api.act.mockClear();
    const second = createRunner(deps, host);
    await second.retryUnsure();
    await flush();
    const body = api.act.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(body.origin).toEqual({ identifyId: 'idn-9' });
    expect(body.input).toMatchObject({ passId: 'P1' });
  });

  it('with no resend on the port is never sent as a request with no code', async () => {
    const clock = fakeClock();
    const { deps, api, unsure } = fakeDeps(clock);
    const entry = {
      key: 'k-hydrated',
      sig: 's:k-hydrated',
      draft: { actionId: 'auto', amount: null },
      at: clock.now() - 1000,
      state: 'retrying' as const,
    };
    await unsure.put({ entry, scannerId: 'scanner-1', input: { method: 'camera' }, sealed });
    const host = {
      state: () => fixtureState({ unsure: [entry], online: true }),
      dispatch: vi.fn(),
      beat: () => undefined,
    };
    await createRunner({ ...deps, api: { ...api, resend: undefined } }, host).retryUnsure();
    await flush();
    expect(api.act).not.toHaveBeenCalled();
  });

  it('a pinned-out or amount draft with a code is kept in memory, not written', async () => {
    const clock = fakeClock();
    const { deps, unsure } = fakeDeps(clock);
    const wire = { code: 'TICKET-0001', method: 'camera' as const };
    const put = vi.spyOn(unsure, 'put');
    const at = clock.now();
    const state = fixtureState({ online: true });
    const host = { state: () => state, dispatch: vi.fn(), beat: () => undefined };
    const runner = createRunner({ ...deps, pin: { get: () => 'out' } as never }, host);
    const plain = { key: 'k-plain', sig: 'c:TICKET-0001', at, state: 'retrying' as const };
    const drafts = {
      'k-plain': { actionId: 'auto', amount: null },
      'k-amount': { actionId: 'redeem', amount: 2 },
    };
    for (const [key, draft] of Object.entries(drafts)) {
      runner.bodies.set(key, { wire, draft, direction: 'out' });
      runner.run([{ c: 'unsure.keep', entry: { ...plain, key, draft } }]);
    }
    await flush();
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]?.[0]).toMatchObject({ entry: { key: 'k-plain' }, direction: 'out' });
  });
});
