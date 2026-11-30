import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { syncOrgUsage } from '../usage/usage-daily.ts';
import { reserveRun } from './reserve.ts';

let kit: Kit;
const db = () => kit.env.DB;

beforeAll(async () => {
  kit = await setupKit();
});

async function org() {
  const o = await makeOrg(kit.fx, { preset: 'standard' });
  await syncOrgUsage(kit.ctx, o.id);
  return o.id;
}

const reserve = (orgId: string, userId: string, threadId: string) =>
  reserveRun(kit.ctx, {
    orgId,
    userId,
    kind: 'modify',
    thread: { id: threadId, targetKind: 'new', targetId: null },
  });

const close = (runId: string) =>
  run(db(), "UPDATE ai_runs SET status = 'done' WHERE id = ?", [runId]);

describe('reservation threads', () => {
  it('refuses a thread of another org or another creator, and writes no run', async () => {
    const [a, b] = [await org(), await org()];
    const thread = kit.fx.ids.id();
    const first = await reserve(a, 'user-1', thread);
    await close(first.runId);
    await expect(reserve(b, 'user-1', thread)).rejects.toMatchObject({
      code: 'AI_THREAD_NOT_FOUND',
    });
    await expect(reserve(a, 'user-2', thread)).rejects.toMatchObject({
      code: 'AI_THREAD_NOT_FOUND',
    });
    expect(await all(db(), 'SELECT id FROM ai_runs WHERE thread_id = ?', [thread])).toHaveLength(1);
    await expect(reserve(a, 'user-1', thread)).resolves.toMatchObject({ threadId: thread });
  });
});

describe('breadth reserve', () => {
  const PM = '2026-11';
  // A $100 budget: the reserve line is $80, a heavy org has drawn $5 or more.
  const LINE = 80_000_000;
  const HEAVY = 5_000_000;

  beforeEach(async () => {
    await run(db(), 'DELETE FROM ai_runs');
    await run(db(), 'DELETE FROM ai_threads');
    await run(db(), "DELETE FROM settings WHERE key LIKE 'ai.%'");
    await run(
      db(),
      `INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'ai.monthlyBudgetUsd', '100', NULL, 1)`,
    );
    clearSettingsCache(db());
    kit.clock.set(Date.UTC(2026, 10, 15, 20, 0, 0));
  });

  const spend = (orgId: string, micros: number) =>
    run(
      db(),
      `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, reserved_credits, cost_micros, platform_month,
         started_at, updated_at) VALUES (?, ?, 't', 'modify', 'done', 6, ?, ?, 1, 1)`,
      [kit.fx.ids.id(), orgId, micros, PM],
    );
  const runs = async () =>
    (await all(db(), 'SELECT id FROM ai_runs WHERE thread_id <> ?', ['t'])).length;

  it('lets a heavy org run below the line', async () => {
    const heavy = await org();
    await spend(heavy, HEAVY);
    await spend('other', LINE - HEAVY - 1_000_000);
    await expect(reserve(heavy, 'user-1', kit.fx.ids.id())).resolves.toMatchObject({
      reservedCredits: 15,
    });
  });

  it('refuses a heavy org past the line and runs a light one', async () => {
    const [heavy, light] = [await org(), await org()];
    await spend(heavy, HEAVY);
    await spend('other', LINE - HEAVY);
    await expect(reserve(heavy, 'user-1', kit.fx.ids.id())).rejects.toMatchObject({
      code: 'AI_SHARE_PAUSED',
      message: 'The assistant is busy this month. It resets Dec 1.',
    });
    expect(await runs()).toBe(0);
    await expect(reserve(light, 'user-1', kit.fx.ids.id())).resolves.toBeDefined();
  });

  it('draws the line exactly at heavyOrgPercent', async () => {
    const [atLine, under] = [await org(), await org()];
    await spend('other', LINE);
    await spend(atLine, HEAVY);
    await spend(under, HEAVY - 1);
    await expect(reserve(atLine, 'user-1', kit.fx.ids.id())).rejects.toMatchObject({
      code: 'AI_SHARE_PAUSED',
    });
    await expect(reserve(under, 'user-1', kit.fx.ids.id())).resolves.toBeDefined();
  });

  it('holds under concurrent inserts', async () => {
    const heavies = [await org(), await org(), await org()];
    const lights = [await org(), await org()];
    await spend('other', LINE);
    for (const h of heavies) await spend(h, HEAVY);
    const settled = await Promise.allSettled(
      [...heavies, ...lights].map((o) => reserve(o, 'user-1', kit.fx.ids.id())),
    );
    expect(settled.map((r) => r.status)).toEqual([
      ...heavies.map(() => 'rejected'),
      ...lights.map(() => 'fulfilled'),
    ]);
    expect(await runs()).toBe(lights.length);
  });
});
