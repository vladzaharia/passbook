import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { syncOrgUsage } from '../usage/usage-daily.ts';
import { startRun } from './repo-runs.ts';
import { reserveRun } from './reserve.ts';
import { settleRunClosing } from './settle.ts';
import { sweepStuckRuns } from './stuck-sweep.ts';

let kit: Kit;
const db = () => kit.env.DB;

beforeAll(async () => {
  kit = await setupKit();
});

async function org() {
  const o = await makeOrg(kit.fx, { preset: 'starter' });
  await syncOrgUsage(kit.ctx, o.id);
  return o.id;
}
const reserve = (orgId: string) =>
  reserveRun(kit.ctx, {
    orgId,
    userId: 'user-1',
    kind: 'modify',
    thread: { id: kit.fx.ids.id(), targetKind: 'new', targetId: null },
  });
const stateOf = (runId: string) =>
  first<{ status: string; credits_charged: number }>(
    db(),
    'SELECT status, credits_charged FROM ai_runs WHERE id = ?',
    [runId],
  );

describe('sweepStuckRuns', () => {
  it.each([true, false])(
    'closes a run with no step for 30 minutes as crashed (started: %s), charges nothing and frees the org',
    async (started) => {
      const orgId = await org();
      const r = await reserve(orgId);
      if (started) await startRun(db(), orgId, r.runId, kit.clock.now());
      await expect(reserve(orgId)).rejects.toThrow();

      await sweepStuckRuns(kit.ctx);
      expect((await stateOf(r.runId))?.status).toBe(started ? 'running' : 'queued');

      kit.clock.advance(31 * 60_000);
      await sweepStuckRuns(kit.ctx);
      expect(await stateOf(r.runId)).toEqual({ status: 'crashed', credits_charged: 0 });
      await expect(reserve(orgId)).resolves.toBeDefined();
    },
  );

  it('keeps a long run that is still stepping', async () => {
    const orgId = await org();
    const r = await reserve(orgId);
    await startRun(db(), orgId, r.runId, kit.clock.now());
    kit.clock.advance(31 * 60_000);
    await run(db(), 'UPDATE ai_runs SET updated_at = ? WHERE id = ?', [kit.clock.now(), r.runId]);
    await sweepStuckRuns(kit.ctx);
    expect((await stateOf(r.runId))?.status).toBe('running');
  });

  it('reports a close only for the call that closed the row', async () => {
    const orgId = await org();
    const r = await reserve(orgId);
    const input = { orgId, runId: r.runId, outcome: 'crashed', stopReason: 'stuck' } as const;
    expect((await settleRunClosing(kit.ctx, input)).closed).toBe(true);
    const again = await settleRunClosing(kit.ctx, input);
    expect(again.row.status).toBe('crashed');
    expect(again.closed).toBe(false);
  });

  it('leaves a run the workflow already closed as crashed', async () => {
    const orgId = await org();
    const r = await reserve(orgId);
    await settleRunClosing(kit.ctx, { orgId, runId: r.runId, outcome: 'crashed', stopReason: 'x' });
    kit.clock.advance(31 * 60_000);
    await run(db(), 'UPDATE ai_runs SET updated_at = ? WHERE id = ?', [kit.clock.now(), r.runId]);
    await sweepStuckRuns(kit.ctx);
    expect((await stateOf(r.runId))?.status).toBe('crashed');
  });
});
