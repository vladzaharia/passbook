import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import { toFail } from '../api/to-fail.ts';
import { createRunner } from './commands.ts';
import { fixtureState } from './fixtures.test-support.ts';
import { fakeClock, fakeDeps, flush } from './store.test-support.ts';

function setup() {
  const { deps, api } = fakeDeps(fakeClock());
  const events: unknown[] = [];
  const identify = vi.fn(async (_b: unknown, _o: { signal: AbortSignal }) => {
    throw new ScanApiError({ status: 403, code: 'IDENTIFY_NOT_ALLOWED' });
  });
  const persist = vi.fn();
  const full = { ...deps, toFail, api: { ...api, identify }, mode: { persist } };
  const host = {
    state: () => fixtureState(),
    dispatch: (e: unknown) => void events.push(e),
    beat: () => undefined,
  };
  return { runner: createRunner(full as never, host as never), api, identify, events, persist };
}

describe('Look up commands', () => {
  it('Check in now sends the act with the identify id and the pass', async () => {
    const t = setup();
    t.runner.run([
      { c: 'identify.checkin', key: 'k1', passId: 'P1', identifyId: 'idn-1' } as never,
    ]);
    await flush();
    const body = t.api.act.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(body.origin).toEqual({ identifyId: 'idn-1' });
    expect(body.input).toMatchObject({ passId: 'P1', method: 'manual' });
    expect(body.idempotencyKey).toBe('k1');
  });

  it('a refused identify carries the server code so the machine can drop the mode', async () => {
    const t = setup();
    t.runner.run([
      { c: 'identify', key: 'k2', input: { id: 'k2', code: 'X' }, via: 'scan' } as never,
    ]);
    await flush();
    expect(t.events).toContainEqual(
      expect.objectContaining({ type: 'identify.failed', key: 'k2', code: 'IDENTIFY_NOT_ALLOWED' }),
    );
  });

  it('persists the mode through the port', () => {
    const t = setup();
    t.runner.run([{ c: 'identify.persist', mode: 'identify' } as never]);
    expect(t.persist).toHaveBeenCalledWith('identify');
  });
});
