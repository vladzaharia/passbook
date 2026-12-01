import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { syncOrgUsage } from '../usage/usage-daily.ts';
import { creditsOf } from './refund.ts';
import { platformMonthSums } from './repo-facts.ts';
import type { RunKind, RunOutcome } from './repo-runs.ts';
import { startRun } from './repo-runs.ts';
import { finishTurn, insertTurn } from './repo-turns.ts';
import { RUN_CAP, reserveRun } from './reserve.ts';
import { settleRun } from './settle.ts';

const NOV15 = Date.UTC(2026, 10, 15, 20, 0, 0);
const PM = '2026-11';

let kit: Kit;
const db = () => kit.env.DB;

beforeAll(async () => {
  kit = await setupKit();
});

beforeEach(async () => {
  await run(db(), 'DELETE FROM ai_runs');
  await run(db(), 'DELETE FROM ai_threads');
  await run(db(), "DELETE FROM usage_daily WHERE meter = 'ai_credits'");
  await run(db(), "DELETE FROM settings WHERE key LIKE 'ai.%'");
  clearSettingsCache(db());
  kit.clock.set(NOV15);
});

const setting = async (scope: string, key: string, value: unknown) => {
  await run(
    db(),
    `INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, NULL, 1)`,
    [scope, key, JSON.stringify(value)],
  );
  clearSettingsCache(db());
};

async function org(preset = 'starter', zone?: string) {
  const o = await makeOrg(kit.fx, { preset });
  if (zone) await setting(`org:${o.id}`, 'org.timeZone', zone);
  await syncOrgUsage(kit.ctx, o.id);
  return o.id;
}

const reserve = (orgId: string, kind: RunKind = 'modify') =>
  reserveRun(kit.ctx, {
    orgId,
    userId: 'user-1',
    kind,
    thread: { id: kit.fx.ids.id(), targetKind: 'new', targetId: null },
  });

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** Reserves, runs one turn per cost and settles. */
async function runAndSettle(
  orgId: string,
  outcome: RunOutcome,
  costs: number[],
  kind: RunKind = 'modify',
) {
  const r = await reserve(orgId, kind);
  await startRun(db(), orgId, r.runId, kit.clock.now());
  for (const [i, costMicros] of costs.entries()) {
    await insertTurn(db(), orgId, r.runId, i + 1, 1, kit.clock.now());
    await finishTurn(db(), orgId, r.runId, i + 1, 1, {
      ...usage,
      state: 'ok',
      model: 'm',
      costMicros,
      stopReason: 'end_turn',
      now: kit.clock.now(),
    });
  }
  return { ...r, row: await settleRun(kit.ctx, { orgId, runId: r.runId, outcome }) };
}

const ledger = async (orgId: string) =>
  (
    await first<{ n: number }>(
      db(),
      "SELECT COALESCE(SUM(quantity), 0) AS n FROM usage_daily WHERE org_id = ? AND meter = 'ai_credits'",
      [orgId],
    )
  )?.n;

const seedRun = (over: {
  org?: string;
  free?: number;
  cost: number;
  status?: string;
  reserved?: number;
}) =>
  run(
    db(),
    `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, reserved_credits, cost_micros, free_bucket,
       platform_month, started_at, updated_at) VALUES (?, ?, 't', 'modify', ?, ?, ?, ?, ?, 1, 1)`,
    [
      kit.fx.ids.id(),
      over.org ?? 'seed-org',
      over.status ?? 'done',
      over.reserved ?? 6,
      over.cost,
      over.free ?? 0,
      PM,
    ],
  );

const seedUsage = (orgId: string, day: string, quantity: number) =>
  run(
    db(),
    "INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, 'ai_credits', ?, ?)",
    [orgId, day, quantity],
  );

describe('reservation refusals', () => {
  it('kill switch: AI_UNAVAILABLE', async () => {
    await setting('platform', 'ai.enabled', false);
    await expect(reserve(await org())).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(await all(db(), 'SELECT id FROM ai_runs')).toEqual([]);
  });

  it('platform cap, open reservations included: AI_BUDGET_PAUSED', async () => {
    await setting('platform', 'ai.monthlyBudgetUsd', 1);
    await seedRun({ cost: 950_000 });
    await expect(reserve(await org())).rejects.toMatchObject({ code: 'AI_BUDGET_PAUSED' });
    expect(await all(db(), "SELECT id FROM ai_runs WHERE status = 'queued'")).toEqual([]);
    // An open run counts its reservation: 98 credits is $0.98 of the $1.00.
    await run(db(), 'DELETE FROM ai_runs');
    await seedRun({ cost: 0, status: 'running', reserved: 98, org: 'other' });
    await expect(reserve(await org())).rejects.toMatchObject({ code: 'AI_BUDGET_PAUSED' });
  });

  it('free bucket: AI_BUDGET_PAUSED for Stub while a paid org still runs', async () => {
    await setting('platform', 'ai.monthlyBudgetUsd', 100);
    await setting('platform', 'ai.freeShare', 10);
    await seedRun({ cost: 9_900_000, free: 1 });
    const err = await reserve(await org('trial')).catch((e) => e);
    expect(err).toMatchObject({ code: 'AI_BUDGET_PAUSED' });
    expect(err.message).toMatch(/free plans/);
    await expect(reserve(await org('starter'))).resolves.toMatchObject({ reservedCredits: 15 });
  });

  it('org month limit: AI_CREDITS_EXHAUSTED', async () => {
    const o = await org('starter');
    await seedUsage(o, '2026-11-02', 145);
    await expect(reserve(o)).rejects.toMatchObject({ code: 'AI_CREDITS_EXHAUSTED' });
  });

  it('org daily max: AI_DAILY_LIMIT', async () => {
    await setting('platform', 'ai.orgDailyMax', 10);
    const o = await org('legacy');
    await seedUsage(o, '2026-11-15', 5);
    await expect(reserve(o)).rejects.toMatchObject({ code: 'AI_DAILY_LIMIT' });
  });

  it('uses the current period zone in the last minutes of the month, when the next period exists', async () => {
    await setting('platform', 'ai.orgDailyMax', 10);
    const o = await org('legacy', 'America/Los_Angeles');
    // 23:55 on Nov 30 in Los Angeles: the December period has been created already.
    kit.clock.set(Date.UTC(2026, 11, 1, 7, 55, 0));
    await syncOrgUsage(kit.ctx, o);
    await seedUsage(o, '2026-11-30', 5);
    // A later setting must not move a month already running.
    await setting(`org:${o}`, 'org.timeZone', 'Asia/Tokyo');
    await expect(reserve(o)).rejects.toMatchObject({ code: 'AI_DAILY_LIMIT' });
  });

  it('concurrency: AI_RUN_ACTIVE at the cap, and raising ai.orgConcurrency admits more runs', async () => {
    const o = await org('legacy');
    await reserve(o);
    await expect(reserve(o)).rejects.toMatchObject({ code: 'AI_RUN_ACTIVE' });
    await setting('platform', 'ai.orgConcurrency', 3);
    await reserve(o);
    await reserve(o);
    await expect(reserve(o)).rejects.toMatchObject({ code: 'AI_RUN_ACTIVE' });
    expect(await all(db(), 'SELECT id FROM ai_runs WHERE org_id = ?', [o])).toHaveLength(3);
  });
});

describe('reservation size', () => {
  it('reserves the run cap, and the floor within 5% of the budget', async () => {
    const o = await org('legacy');
    expect((await reserve(o, 'create')).reservedCredits).toBe(RUN_CAP.create);
    await run(db(), 'DELETE FROM ai_runs');
    await setting('platform', 'ai.monthlyBudgetUsd', 100);
    await seedRun({ cost: 96_000_000 });
    expect((await reserve(o, 'create')).reservedCredits).toBe(20);
    await run(db(), 'DELETE FROM ai_runs');
    await seedRun({ cost: 96_000_000 });
    expect((await reserve(o, 'modify')).reservedCredits).toBe(6);
  });

  it('shrinks to what the org has left, and writes the thread with the run', async () => {
    const o = await org('starter');
    await seedUsage(o, '2026-11-02', 130);
    const r = await reserve(o, 'create');
    expect(r.reservedCredits).toBe(20);
    const t = await first<{ org_id: string }>(db(), 'SELECT org_id FROM ai_threads WHERE id = ?', [
      r.threadId,
    ]);
    expect(t?.org_id).toBe(o);
  });
});

describe('settle and refunds', () => {
  const COST: [number, number] = [123_456, 200_001];
  const credits = creditsOf(COST[0] + COST[1]);

  it.each<[RunOutcome, boolean]>([
    ['done', true],
    ['proposal', true],
    ['question', true],
    ['cancelled', true],
    ['capped', true],
    ['refused', false],
    ['upstream_error', false],
    ['failed', false],
    ['killed', false],
    ['crashed', false],
  ])('%s charges the org: %s, and the platform books the cost', async (outcome, charged) => {
    const o = await org('legacy');
    const { row } = await runAndSettle(o, outcome, COST, 'create');
    expect(credits).toBe(33);
    expect(row.creditsCharged).toBe(charged ? credits : 0);
    expect(row.costMicros).toBe(323_457);
    expect(await ledger(o)).toBe(charged ? credits : 0);
    expect((await platformMonthSums(db(), PM)).totalMicros).toBe(323_457);
  });

  it('never charges the org more than the run reserved, and still books the real cost', async () => {
    const o = await org('legacy');
    const { row, reservedCredits } = await runAndSettle(o, 'done', COST);
    expect(reservedCredits).toBe(RUN_CAP.modify);
    expect(row.creditsCharged).toBe(reservedCredits);
    expect(row.costMicros).toBe(323_457);
    expect(await ledger(o)).toBe(reservedCredits);
    expect((await platformMonthSums(db(), PM)).totalMicros).toBe(323_457);
  });

  it('a crash with unknown usage charges the org 0 and the call worst case to the platform', async () => {
    const o = await org('legacy');
    const r = await reserve(o);
    await startRun(db(), o, r.runId, kit.clock.now());
    await insertTurn(db(), o, r.runId, 1, 1, kit.clock.now());
    const row = await settleRun(kit.ctx, {
      orgId: o,
      runId: r.runId,
      outcome: 'crashed',
      worstCaseMicros: 250_000,
    });
    expect(row.creditsCharged).toBe(0);
    expect(row.costMicros).toBe(250_000);
    expect(await ledger(o)).toBe(0);
    expect((await platformMonthSums(db(), PM)).totalMicros).toBe(250_000);
  });

  it('a crashed turn is never in the org charge of a run that finished', async () => {
    const o = await org('legacy');
    const r = await reserve(o);
    await insertTurn(db(), o, r.runId, 1, 1, kit.clock.now());
    await insertTurn(db(), o, r.runId, 2, 1, kit.clock.now());
    await finishTurn(db(), o, r.runId, 2, 1, {
      ...usage,
      state: 'ok',
      model: 'm',
      costMicros: 10_001,
      stopReason: 'end_turn',
      now: kit.clock.now(),
    });
    const row = await settleRun(kit.ctx, {
      orgId: o,
      runId: r.runId,
      outcome: 'done',
      worstCaseMicros: 400_000,
    });
    expect(row.creditsCharged).toBe(2);
    expect(row.costMicros).toBe(410_001);
  });

  it('settling twice charges once', async () => {
    const o = await org('legacy');
    const { runId } = await runAndSettle(o, 'done', [50_000]);
    await settleRun(kit.ctx, { orgId: o, runId, outcome: 'done' });
    expect(await ledger(o)).toBe(5);
  });
});

describe('ledger', () => {
  it('equals the brute-force sum of the fixtures, per org and in total', async () => {
    const orgs = [await org('legacy'), await org('standard'), await org('premium')];
    const outcomes: RunOutcome[] = ['done', 'refused', 'proposal', 'cancelled', 'failed', 'capped'];
    const expected = new Map<string, number>();
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 30; i++) {
      kit.clock.set(NOV15 + i * 3_600_000 * 7);
      const o = orgs[i % 3] as string;
      const outcome = outcomes[next(outcomes.length)] as RunOutcome;
      const costs = Array.from({ length: 1 + next(4) }, () => 1 + next(400_000));
      await syncOrgUsage(kit.ctx, o);
      const settled = await runAndSettle(o, outcome, costs);
      expect(settled.row.creditsCharged).toBeLessThanOrEqual(settled.reservedCredits);
      if (outcome !== 'refused' && outcome !== 'failed')
        expected.set(
          o,
          (expected.get(o) ?? 0) +
            Math.min(settled.reservedCredits, creditsOf(costs.reduce((a, b) => a + b, 0))),
        );
    }
    for (const o of orgs) expect(await ledger(o)).toBe(expected.get(o) ?? 0);
    const total = [...expected.values()].reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(0);
    const all2 = await first<{ n: number }>(
      db(),
      "SELECT SUM(quantity) AS n FROM usage_daily WHERE meter = 'ai_credits'",
    );
    expect(all2?.n).toBe(total);
    const runs = await first<{ n: number }>(db(), 'SELECT SUM(credits_charged) AS n FROM ai_runs');
    expect(runs?.n).toBe(total);
  });

  describe('in the org zone', () => {
    // Auckland is UTC+13 on 30 Nov: local midnight of 1 Dec is 30 Nov 11:00Z.
    const ZONE = 'Pacific/Auckland';
    const NOV30_2330_LOCAL = Date.UTC(2026, 10, 30, 10, 30);
    const DEC1_0030_LOCAL = Date.UTC(2026, 10, 30, 11, 30);

    it('the 151st credit is refused at the end of the org month and fine in the next', async () => {
      kit.clock.set(NOV30_2330_LOCAL);
      const fits = await org('starter', ZONE);
      const over = await org('starter', ZONE);
      await seedUsage(fits, '2026-11-30', 144);
      await seedUsage(over, '2026-11-30', 145);
      expect(await ledger(fits)).toBe(144);
      expect(await ledger(over)).toBe(145);
      kit.clock.set(NOV30_2330_LOCAL + 60_000);
      await expect(reserve(fits)).resolves.toMatchObject({ reservedCredits: 6 });
      await expect(reserve(over)).rejects.toMatchObject({ code: 'AI_CREDITS_EXHAUSTED' });
      // 00:30 on 1 Dec in Auckland, still 30 Nov in UTC: the org month has turned.
      kit.clock.set(DEC1_0030_LOCAL);
      await expect(reserve(over)).resolves.toMatchObject({ reservedCredits: 15 });
    });

    it('the trigger counts on the org-zone day of started_at', async () => {
      kit.clock.set(Date.UTC(2026, 10, 30, 20, 0));
      const o = await org('starter', ZONE);
      await runAndSettle(o, 'done', [30_000]);
      const days = await all<{ local_day: string; quantity: number; utc_fallback: number }>(
        db(),
        "SELECT local_day, quantity, utc_fallback FROM usage_daily WHERE org_id = ? AND meter = 'ai_credits'",
        [o],
      );
      expect(days).toEqual([{ local_day: '2026-12-01', quantity: 3, utc_fallback: 0 }]);
    });

    it('falls back to the UTC date when the day bounds do not exist yet', async () => {
      kit.clock.set(Date.UTC(2026, 10, 30, 20, 0));
      const o = (await makeOrg(kit.fx, { preset: 'starter' })).id;
      await runAndSettle(o, 'done', [30_000]);
      const day = await first<{ local_day: string; utc_fallback: number }>(
        db(),
        "SELECT local_day, utc_fallback FROM usage_daily WHERE org_id = ? AND meter = 'ai_credits'",
        [o],
      );
      expect(day).toEqual({ local_day: '2026-11-30', utc_fallback: 1 });
    });
  });
});
