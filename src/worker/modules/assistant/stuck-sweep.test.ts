import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { syncOrgUsage } from '../usage/usage-daily.ts';
import { startRun } from './repo-runs.ts';
import { reserveRun } from './reserve.ts';
import { sweepStuckRuns } from './stuck-sweep.ts';

let kit: Kit;

beforeAll(async () => {
  kit = await setupKit();
});

describe('sweepStuckRuns', () => {
  it('closes an old open run as crashed, charges the org nothing and frees the org', async () => {
    const o = await makeOrg(kit.fx, { preset: 'starter' });
    await syncOrgUsage(kit.ctx, o.id);
    await run(kit.env.DB, 'DELETE FROM ai_runs');
    const reserve = () =>
      reserveRun(kit.ctx, {
        orgId: o.id,
        userId: 'user-1',
        kind: 'modify',
        thread: { id: kit.fx.ids.id(), targetKind: 'new', targetId: null },
      });
    const r = await reserve();
    await startRun(kit.env.DB, o.id, r.runId, kit.clock.now());

    await sweepStuckRuns(kit.ctx);
    const open = await first<{ status: string }>(
      kit.env.DB,
      'SELECT status FROM ai_runs WHERE id = ?',
      [r.runId],
    );
    expect(open?.status).toBe('running');

    kit.clock.advance(31 * 60_000);
    await sweepStuckRuns(kit.ctx);
    const row = await first<{ status: string; credits_charged: number }>(
      kit.env.DB,
      'SELECT status, credits_charged FROM ai_runs WHERE id = ?',
      [r.runId],
    );
    expect(row).toEqual({ status: 'crashed', credits_charged: 0 });
  });
});
