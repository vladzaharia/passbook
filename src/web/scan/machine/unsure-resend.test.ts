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
      sig: 'c:x',
      draft: { actionId: 'auto', amount: null },
      at: clock.now() - 1000,
      state: 'retrying' as const,
    };
    await unsure.put({ entry, scannerId: 'scanner-1', input: { method: 'camera' }, sealed });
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
      { key: 'k-hydrated', sealed, method: 'camera', clientTs: entry.at },
      expect.anything(),
    );
    expect(api.act).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'answer', key: 'k-hydrated' }),
    );
  });
});
