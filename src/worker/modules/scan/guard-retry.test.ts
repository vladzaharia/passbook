import type { Context } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppBindings } from '../../platform/context.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import { registerGuardRedo, retryOnStaleGuard } from './guard-retry.ts';

const ctx = () => ({}) as Context<AppBindings>;
const stale = () =>
  new ConflictError('Configuration changed. Reload and retry.', 'SCAN_CONFIG_CHANGED');

describe('retryOnStaleGuard', () => {
  it('runs the guard once more and the action once more, then refuses a second stale', async () => {
    const c = ctx();
    let redos = 0;
    let runs = 0;
    registerGuardRedo(c, async () => void redos++);
    await expect(
      retryOnStaleGuard(c, async () => {
        runs++;
        throw stale();
      }),
    ).rejects.toMatchObject({ code: 'SCAN_CONFIG_CHANGED' });
    expect({ redos, runs }).toEqual({ redos: 1, runs: 2 });
  });

  it('returns the second result when the redo cured it', async () => {
    const c = ctx();
    registerGuardRedo(c, async () => {});
    let runs = 0;
    const out = await retryOnStaleGuard(c, async () => {
      if (++runs === 1) throw stale();
      return 'ok';
    });
    expect(out).toBe('ok');
  });

  it('does not retry without a registered redo (a miss) or for other codes', async () => {
    let runs = 0;
    await expect(
      retryOnStaleGuard(ctx(), async () => {
        runs++;
        throw stale();
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    const c = ctx();
    registerGuardRedo(c, async () => {
      runs += 100;
    });
    await expect(
      retryOnStaleGuard(c, async () => {
        runs++;
        throw new NotFoundError('x', 'NOPE');
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(runs).toBe(2);
  });

  it('a redo that refuses surfaces its refusal and the action is not run again', async () => {
    const c = ctx();
    registerGuardRedo(c, async () => {
      throw new NotFoundError('gone', 'SCANNER_REVOKED');
    });
    let runs = 0;
    await expect(
      retryOnStaleGuard(c, async () => {
        runs++;
        throw stale();
      }),
    ).rejects.toMatchObject({ code: 'SCANNER_REVOKED' });
    expect(runs).toBe(1);
  });

  it('does not re-run the guard for a staff or actor denial', async () => {
    for (const denial of [
      new ConflictError('Staff changed.', 'SCAN_STAFF_CHANGED'),
      new ConflictError('Actor changed.', 'ACTOR_CHANGED'),
    ]) {
      const c = ctx();
      let redos = 0;
      registerGuardRedo(c, async () => void redos++);
      await expect(
        retryOnStaleGuard(c, async () => {
          throw denial;
        }),
      ).rejects.toMatchObject({ code: denial.code });
      expect(redos).toBe(0);
    }
  });
});
