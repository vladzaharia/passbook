import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { sweepAssistantBudget } from './budget.ts';
import { seedRun as seedLoopRun } from './loop/loop-test-fixtures.ts';
import { getRun } from './repo-runs.ts';
import { reserveRun } from './reserve.ts';
import { dailyAssistantRetention } from './retention.ts';

const NOV15 = Date.UTC(2026, 10, 15, 20, 0, 0);
const DAY = 86_400_000;
const PM = '2026-11';

let kit: Kit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
const send = vi.fn(async () => ({ messageId: 'm' }));
const db = () => kit.env.DB;

beforeAll(async () => {
  kit = await setupKit();
  kit.clock.set(NOV15);
  (kit.env as unknown as { EMAIL: unknown }).EMAIL = { send };
  (kit.env as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY = 'k';
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  await run(
    db(),
    `INSERT OR IGNORE INTO users (id, primary_email, created_at, last_roles) VALUES ('adm-ai4', 'admin-ai4@example.test', 1, '["admin"]')`,
  );
});

beforeEach(async () => {
  for (const t of ['ai_run_messages', 'ai_run_turns', 'ai_runs', 'ai_threads', 'ai_budget_alerts'])
    await run(db(), `DELETE FROM ${t}`);
  await run(db(), "DELETE FROM settings WHERE key LIKE 'ai.%'");
  clearSettingsCache(db());
  kit.clock.set(NOV15);
  send.mockClear();
});

const setting = async (key: string, value: unknown) => {
  await run(
    db(),
    `INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', ?, ?, NULL, 1)`,
    [key, JSON.stringify(value)],
  );
  clearSettingsCache(db());
};

/** Spend in dollars of a closed run; with a $100 budget one dollar is one percent. */
const spend = (usd: number, id = kit.fx.ids.id()) =>
  run(
    db(),
    `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, reserved_credits, cost_micros, platform_month,
       started_at, updated_at) VALUES (?, 'o', 't', 'modify', 'done', 6, ?, ?, 1, 1)`,
    [id, usd * 1_000_000, PM],
  );
const fired = async () =>
  (await all<{ threshold: number }>(db(), 'SELECT threshold FROM ai_budget_alerts ORDER BY 1')).map(
    (r) => r.threshold,
  );

describe('ai.budget', () => {
  it('fires each threshold once per month', async () => {
    await setting('ai.monthlyBudgetUsd', 100);
    await spend(55);
    await sweepAssistantBudget(kit.ctx);
    const admins = send.mock.calls.length;
    expect(admins).toBeGreaterThan(0);
    await sweepAssistantBudget(kit.ctx);
    expect(await fired()).toEqual([50]);
    expect(send).toHaveBeenCalledTimes(admins);
    await spend(30);
    await sweepAssistantBudget(kit.ctx);
    await sweepAssistantBudget(kit.ctx);
    expect(await fired()).toEqual([50, 80]);
    const audit = await all<{ action: string }>(
      db(),
      "SELECT action FROM audit_log WHERE action = 'platform.assistant.budget'",
    );
    expect(audit).toHaveLength(2);
    kit.clock.set(Date.UTC(2026, 11, 15, 20));
    await spend(0);
    await sweepAssistantBudget(kit.ctx);
    expect(await fired()).toEqual([50, 80]);
  });

  it('reserves only the floor at 95% and refuses at 100%', async () => {
    await setting('ai.monthlyBudgetUsd', 100);
    await spend(96);
    const a = await seedLoopRun(kit, 'create');
    expect((await getRun(db(), a.orgId, a.runId))?.reservedCredits).toBe(20);
    await sweepAssistantBudget(kit.ctx);
    expect(await fired()).toEqual([50, 80, 95]);
    await spend(4);
    await sweepAssistantBudget(kit.ctx);
    expect(await fired()).toEqual([50, 80, 95, 100]);
    await expect(
      reserveRun(kit.ctx, {
        orgId: a.orgId,
        userId: a.userId,
        kind: 'modify',
        thread: { id: kit.fx.ids.id(), targetKind: 'new', targetId: null },
      }),
    ).rejects.toMatchObject({ code: 'AI_BUDGET_PAUSED' });
  });

  it('is quiet with no spend', async () => {
    await sweepAssistantBudget(kit.ctx);
    expect(await fired()).toEqual([]);
  });
});

describe('GET /platform/assistant/budget and status', () => {
  const get = (path: string, headers: Record<string, string>) =>
    app.request(`https://wallet.test${path}`, { headers }, kit.env);

  it('is for platform admins only', async () => {
    expect((await get('/api/v1/platform/assistant/budget', auth.user())).status).toBe(403);
    const res = await get('/api/v1/platform/assistant/budget', auth.admin());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ month: PM, budgetUsd: 190, killed: false });
  });

  it('refuses a Platform key holding platform:status or platform:read', async () => {
    for (const scope of ['platform:status', 'platform:read'] as const) {
      const key = await makeApiKey(kit.fx, {
        orgId: null,
        kind: 'platform',
        scopes: [scope],
        expiresAt: kit.clock.now() + 30 * DAY,
        ipAllow: ['198.51.100.0/24'],
      });
      const headers = { ...key.headers, 'cf-connecting-ip': '198.51.100.7' };
      expect((await get('/api/v1/platform/assistant/budget', headers)).status).toBe(403);
    }
  });

  it('reports top orgs, daily spend, forecast, counts and who turned it off', async () => {
    const at = Date.UTC(2026, 10, 3, 12, 0, 0);
    const seed = (id: string, orgId: string, usd: number, startedAt: number) =>
      run(
        db(),
        `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, reserved_credits, credits_charged, cost_micros,
           platform_month, started_at, updated_at) VALUES (?, ?, 't', 'modify', 'done', 6, ?, ?, ?, ?, 1)`,
        [id, orgId, usd * 100, usd * 1_000_000, PM, startedAt],
      );
    await seed('r1', kit.org.id, 10, at);
    await seed('r2', kit.org.id, 5, at + DAY);
    await seed('r3', 'other-org', 2, at + DAY);
    // Nov 1 01:30 in Los Angeles (still PDT).
    await seed('r4', 'other-org', 1, Date.UTC(2026, 10, 1, 8, 30, 0));
    await run(
      db(),
      `INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, detail)
       VALUES (?, NULL, 'user', 'adm-ai4', 'settings.update', 'settings', 'platform', ?)`,
      [NOV15, JSON.stringify({ changes: { 'ai.enabled': { from: true, to: false } } })],
    );
    await setting('ai.enabled', false);
    const body = (await (await get('/api/v1/platform/assistant/budget', auth.admin())).json()) as {
      topOrgs: { orgId: string; name: string; credits: number; usd: number }[];
      daily: { day: string; usd: number }[];
      forecastUsd: number;
      runs: number;
      credits: number;
      turnedOff: { by: string; at: number } | null;
    };
    expect(body.topOrgs.map((o) => [o.orgId, o.credits, o.usd])).toEqual([
      [kit.org.id, 1500, 15],
      ['other-org', 300, 3],
    ]);
    expect(body.topOrgs[0]?.name).toBe(kit.org.name);
    expect(body.daily).toEqual([
      { day: '2026-11-01', usd: 1 },
      { day: '2026-11-03', usd: 10 },
      { day: '2026-11-04', usd: 7 },
    ]);
    expect(body.runs).toBe(4);
    expect(body.credits).toBe(1800);
    // 18 dollars over 14.5 of 30 days, straight line.
    expect(body.forecastUsd).toBeGreaterThan(36);
    expect(body.forecastUsd).toBeLessThan(38.5);
    expect(body.turnedOff).toEqual({ by: 'admin-ai4@example.test', at: NOV15 });
  });

  it('has no turnedOff while the assistant is on', async () => {
    const body = (await (await get('/api/v1/platform/assistant/budget', auth.admin())).json()) as {
      turnedOff: unknown;
      topOrgs: unknown[];
      forecastUsd: number;
    };
    expect(body).toMatchObject({ turnedOff: null, topOrgs: [], forecastUsd: 0 });
  });

  it('reports spend and thresholds', async () => {
    await setting('ai.monthlyBudgetUsd', 100);
    await spend(60);
    await sweepAssistantBudget(kit.ctx);
    const body = (await (await get('/api/v1/platform/assistant/budget', auth.admin())).json()) as {
      spentUsd: number;
      thresholds: number[];
    };
    expect(body).toMatchObject({ spentUsd: 60, thresholds: [50] });
  });

  it('status pauses at 100% and warns at 80%', async () => {
    const status = async () =>
      (await (
        await get(`/api/v1/assistant/status?orgId=${kit.org.id}`, auth.admin())
      ).json()) as Record<string, unknown>;
    await setting('ai.monthlyBudgetUsd', 100);
    await spend(85);
    expect(await status()).toMatchObject({ available: true, paused: false, banner: 'budget_low' });
    await spend(15);
    expect(await status()).toMatchObject({
      available: false,
      reason: 'budget_paused',
      paused: true,
    });
    await setting('ai.enabled', false);
    expect(await status()).toMatchObject({ reason: 'platform_off' });
  });
});

describe('ai.retention', () => {
  const thread = (id: string, at: number) =>
    run(
      db(),
      `INSERT INTO ai_threads (id, org_id, created_by, target_kind, title, created_at, last_activity_at)
       VALUES (?, 'o', 'u', 'new', 'Secret title', ?, ?)`,
      [id, at, at],
    );
  const seedThread = async (id: string, at: number) => {
    await thread(id, at);
    await run(
      db(),
      `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, reserved_credits, cost_micros, platform_month,
         draft, proposal, started_at, updated_at) VALUES (?, 'o', ?, 'create', 'done', 20, 5, ?, 'd', 'p', ?, ?)`,
      [`r-${id}`, id, PM, at, at],
    );
    await run(
      db(),
      `INSERT INTO ai_run_messages (id, run_id, thread_id, org_id, seq, role, content, created_at)
       VALUES (?, ?, ?, 'o', 0, 'user', 'hello', ?)`,
      [`m-${id}`, `r-${id}`, id, at],
    );
  };

  it('purges text at 30 days, keeps metadata, deletes at 13 months, and is idempotent', async () => {
    await seedThread('old', NOV15 - 31 * DAY);
    await seedThread('new', NOV15 - 5 * DAY);
    await seedThread('ancient', NOV15 - 400 * DAY);
    await dailyAssistantRetention(kit.ctx);
    await dailyAssistantRetention(kit.ctx);
    const msgs = await all<{ id: string }>(db(), 'SELECT id FROM ai_run_messages');
    expect(msgs.map((m) => m.id)).toEqual(['m-new']);
    const old = await first<{ draft: string | null; proposal: string | null; cost_micros: number }>(
      db(),
      "SELECT draft, proposal, cost_micros FROM ai_runs WHERE id = 'r-old'",
    );
    expect(old).toEqual({ draft: null, proposal: null, cost_micros: 5 });
    expect(
      await first(db(), "SELECT title, purged_at FROM ai_threads WHERE id = 'old'"),
    ).toMatchObject({ title: null, purged_at: NOV15 });
    expect(
      await first<{ title: string }>(db(), "SELECT title FROM ai_threads WHERE id = 'new'"),
    ).toEqual({ title: 'Secret title' });
    expect(await first(db(), "SELECT 1 FROM ai_threads WHERE id = 'ancient'")).toBeNull();
    expect(await first(db(), "SELECT 1 FROM ai_runs WHERE id = 'r-ancient'")).toBeNull();
  });
});
