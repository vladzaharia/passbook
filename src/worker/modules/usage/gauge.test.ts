import { beforeAll, describe, expect, it, vi } from 'vitest';
import { countQueries } from '../../jobs/query-counter.ts';
import { all, run } from '../../platform/db.ts';
import { recordPassEvent } from '../events/record.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { feedOf, seedEndpoint } from '../webhooks/webhooks-test-fixtures.ts';
import { closeDays } from './gauge.ts';
import { dailyCloseSpans } from './jobs-spans.ts';
import { usageTick } from './jobs-tick.ts';
import { SETTLE_MS, TICK_BUDGET, TICK_SLICE } from './repo-gauge.ts';
import { apiCallsSql } from './repo-gauge-soft.ts';
import { spansOfPass } from './repo-spans.ts';
import { syncOrgUsage } from './usage-daily.ts';

const DAY = 86_400_000;
const NOV15 = Date.UTC(2026, 10, 15, 20, 0, 0);
const IDLE = 90 * DAY;

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});
const kit = () => rk.kit;
const db = () => rk.kit.env.DB;

async function freshOrg() {
  const o = await rk.org();
  kit().clock.set(NOV15);
  await syncOrgUsage(kit().ctx, o.orgId);
  return o;
}

interface SpanSeed {
  pass: string;
  from: number;
  to?: number | null;
  expires?: number | null;
  lastUsed?: number;
}
let seq = 0;
const addSpan = (orgId: string, s: SpanSeed) =>
  run(
    db(),
    `INSERT INTO pass_live_spans (id, org_id, pass_id, platform, live_from, live_to, end_reason, expires_at, last_used_at)
     VALUES (?, ?, ?, 'web', ?, ?, ?, ?, ?)`,
    [
      `sp-${++seq}`,
      orgId,
      s.pass,
      s.from,
      s.to ?? null,
      s.to == null ? null : 'void',
      s.expires ?? null,
      s.lastUsed ?? s.from,
    ],
  );

const gauge = (orgId: string) =>
  all<{ local_day: string; value: number; final: number }>(
    db(),
    "SELECT local_day, value, final FROM usage_gauge_daily WHERE org_id = ? AND meter = 'live_passes' ORDER BY local_day",
    [orgId],
  );

/** The gauge from the definition alone, in JavaScript: no SQL view, no tidy-up job. */
async function bruteForce(orgId: string, now: number) {
  const spans = await all<{
    pass_id: string;
    live_from: number;
    live_to: number | null;
    expires_at: number | null;
    last_used_at: number;
  }>(
    db(),
    'SELECT pass_id, live_from, live_to, expires_at, last_used_at FROM pass_live_spans WHERE org_id = ?',
    [orgId],
  );
  const days = await all<{ local_day: string; start_ms: number; end_ms: number }>(
    db(),
    'SELECT local_day, start_ms, end_ms FROM usage_day_bounds WHERE org_id = ? AND start_ms <= ? ORDER BY start_ms',
    [orgId, now],
  );
  return days.map((d) => {
    const live = new Set<string>();
    for (const s of spans) {
      const end = Math.max(
        s.live_from,
        Math.min(s.live_to ?? Infinity, s.expires_at ?? Infinity, s.last_used_at + IDLE),
      );
      if (s.live_from < d.end_ms && Math.max(end, s.live_from + 1) > d.start_ms)
        live.add(s.pass_id);
    }
    return { local_day: d.local_day, value: live.size, final: d.end_ms + SETTLE_MS <= now ? 1 : 0 };
  });
}

// Los Angeles is UTC-8 in November: local day N starts at N 08:00Z.
const LA = (day: number, hour = 0) => Date.UTC(2026, 10, day, 8 + hour);

async function fixtureOrg() {
  const o = await freshOrg();
  const id = o.orgId;
  const n = ++seq;
  // Open, idle only far in the future.
  await addSpan(id, { pass: `a${n}`, from: LA(3, 5), lastUsed: LA(14) });
  // Open but expired on the 5th: the tidy-up job has not closed it.
  await addSpan(id, { pass: `b${n}`, from: LA(3, 2), expires: LA(5, 12) });
  // Open and idle for 90 days on the 8th at 08:00 local.
  await addSpan(id, { pass: `c${n}`, from: LA(8) - IDLE, lastUsed: LA(8) - IDLE });
  // Closed span over three days.
  await addSpan(id, { pass: `d${n}`, from: LA(10, 3), to: LA(12, 1) });
  // Zero length span on the 14th.
  await addSpan(id, { pass: `e${n}`, from: LA(14, 10), to: LA(14, 10) });
  // One pass, two spans on one day: counted once.
  await addSpan(id, { pass: `f${n}`, from: LA(4, 1), to: LA(4, 2) });
  await addSpan(id, { pass: `f${n}`, from: LA(4, 5), to: LA(4, 6) });
  // A span ending exactly at midnight does not touch the next day.
  await addSpan(id, { pass: `g${n}`, from: LA(6, 20), to: LA(7) });
  // Another org's span never counts.
  const other = await freshOrg();
  await addSpan(other.orgId, { pass: `z${n}`, from: LA(2), lastUsed: LA(14) });
  return id;
}

describe('live-passes gauge', () => {
  it('equals brute force with a lagging close-spans job, and still does once the job has run', async () => {
    const orgId = await fixtureOrg();
    expect(await closeDays(kit().ctx, orgId)).toBe(true);
    const lagging = await gauge(orgId);
    expect(lagging).toEqual(await bruteForce(orgId, NOV15));
    expect(lagging.find((d) => d.local_day === '2026-11-05')?.value).toBe(3);
    expect(lagging.find((d) => d.local_day === '2026-11-06')?.value).toBe(3);
    // 'b' ended on the 5th, 'c' at the start of the 8th, 'g' at midnight of the 7th.
    expect(lagging.find((d) => d.local_day === '2026-11-07')?.value).toBe(2);
    expect(lagging.find((d) => d.local_day === '2026-11-09')?.value).toBe(1);
    expect(lagging.find((d) => d.local_day === '2026-11-14')?.value).toBe(2);
    expect(lagging.at(-1)).toMatchObject({ local_day: '2026-11-15', final: 0 });
    expect(lagging.slice(0, -1).every((d) => d.final === 1)).toBe(true);

    await dailyCloseSpans(kit().ctx);
    await run(db(), 'DELETE FROM usage_gauge_daily WHERE org_id = ?', [orgId]);
    await run(db(), 'UPDATE usage_gauge_state SET claimed_until = 0 WHERE org_id = ?', [orgId]);
    await closeDays(kit().ctx, orgId);
    expect(await gauge(orgId)).toEqual(lagging);
  });

  it('is idempotent and keeps a final day as it was', async () => {
    const orgId = await fixtureOrg();
    await closeDays(kit().ctx, orgId);
    const first = await gauge(orgId);
    await closeDays(kit().ctx, orgId);
    expect(await gauge(orgId)).toEqual(first);
    // A span that appears later for a final day does not change it; today's provisional row follows.
    await addSpan(orgId, { pass: `late${seq}`, from: LA(3, 3), to: LA(3, 4) });
    await addSpan(orgId, { pass: `now${seq}`, from: LA(15, 1), to: LA(15, 2) });
    await closeDays(kit().ctx, orgId);
    const after = await gauge(orgId);
    expect(after.find((d) => d.local_day === '2026-11-03')).toEqual(
      first.find((d) => d.local_day === '2026-11-03'),
    );
    expect(after.at(-1)?.value).toBe((first.at(-1)?.value ?? 0) + 1);
  });

  it('turns a day final an hour after it ends', async () => {
    const orgId = await fixtureOrg();
    await closeDays(kit().ctx, orgId);
    kit().clock.set(LA(16) + SETTLE_MS - 1);
    await run(db(), 'UPDATE usage_gauge_state SET claimed_until = 0 WHERE org_id = ?', [orgId]);
    await syncOrgUsage(kit().ctx, orgId);
    await closeDays(kit().ctx, orgId);
    expect((await gauge(orgId)).find((d) => d.local_day === '2026-11-15')?.final).toBe(0);
    kit().clock.set(LA(16) + SETTLE_MS);
    await run(db(), 'UPDATE usage_gauge_state SET claimed_until = 0 WHERE org_id = ?', [orgId]);
    await closeDays(kit().ctx, orgId);
    expect((await gauge(orgId)).find((d) => d.local_day === '2026-11-15')?.final).toBe(1);
    kit().clock.set(NOV15);
  });

  it('leaves an org held by another run alone', async () => {
    const o = await freshOrg();
    await run(db(), 'INSERT INTO usage_gauge_state (org_id, claimed_until) VALUES (?, ?)', [
      o.orgId,
      NOV15 + 60_000,
    ]);
    expect(await closeDays(kit().ctx, o.orgId)).toBe(false);
    expect(await gauge(o.orgId)).toEqual([]);
  });
});

describe('expire and revert', () => {
  it('floors an expired span at the version time and reopens it, reading as brute force throughout', async () => {
    const pass = await kit().pass();
    const orgId = pass.orgId;
    kit().clock.set(LA(3, 2));
    await syncOrgUsage(kit().ctx, orgId);
    await recordPassEvent(kit().ctx, {
      orgId,
      passId: pass.id,
      mode: pass.mode,
      kind: 'device.registered',
      at: LA(3, 2),
      data: {},
    });
    const version = (n: number, expires: number | null, at: number) =>
      run(
        db(),
        `INSERT INTO pass_versions (pass_id, version, template_version, personalization, pass_json, cause, created_at)
         VALUES (?, ?, '1', '{}', ?, 'admin', ?)`,
        [
          pass.id,
          n,
          JSON.stringify(expires ? { expirationDate: new Date(expires).toISOString() } : {}),
          at,
        ],
      );
    // Expired long before, but set on the 5th: the span ends at the 5th, not before.
    await version(90, LA(1), LA(5, 4));
    kit().clock.set(NOV15);
    await dailyCloseSpans(kit().ctx);
    const closed = await spansOfPass(db(), orgId, pass.id);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ liveTo: LA(5, 4), endReason: 'expiry' });
    await syncOrgUsage(kit().ctx, orgId);
    expect(await closeDays(kit().ctx, orgId)).toBe(true);
    const expired = await gauge(orgId);
    expect(expired).toEqual(await bruteForce(orgId, NOV15));
    expect(expired.find((d) => d.local_day === '2026-11-05')?.value).toBe(1);
    expect(expired.find((d) => d.local_day === '2026-11-06')?.value).toBe(0);

    // Reverted on the 10th: a new span opens there.
    await version(91, null, LA(10, 3));
    expect(await spansOfPass(db(), orgId, pass.id)).toHaveLength(2);
    await run(db(), 'DELETE FROM usage_gauge_daily WHERE org_id = ?', [orgId]);
    await run(db(), 'UPDATE usage_gauge_state SET claimed_until = 0 WHERE org_id = ?', [orgId]);
    expect(await closeDays(kit().ctx, orgId)).toBe(true);
    const reopened = await gauge(orgId);
    expect(reopened).toEqual(await bruteForce(orgId, NOV15));
    expect(reopened.find((d) => d.local_day === '2026-11-09')?.value).toBe(0);
    expect(reopened.find((d) => d.local_day === '2026-11-10')?.value).toBe(1);
    expect(reopened.find((d) => d.local_day === '2026-11-14')?.value).toBe(1);
  });
});

describe('usage.tick', () => {
  const fetchSpy = vi.fn(async () => Response.json({ data: [{ n: '1' }] }));
  const gaugeRows = (ids: string[]) =>
    all<{ org_id: string }>(
      db(),
      `SELECT DISTINCT org_id FROM usage_gauge_daily WHERE meter = 'live_passes' AND org_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );

  it('runs a slice of due orgs, stores their gauge and refresh time, then finds nothing due', async () => {
    kit().clock.set(NOV15);
    await run(db(), 'DELETE FROM usage_gauge_state');
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await freshOrg()).orgId);
    const orgCount = (await all<{ n: number }>(db(), 'SELECT COUNT(*) AS n FROM orgs'))[0]?.n ?? 0;
    for (let i = 0; i <= orgCount / TICK_SLICE; i++) await usageTick(kit().ctx);
    const state = await all<{ org_id: string; refreshed_at: number; claimed_until: number }>(
      db(),
      `SELECT org_id, refreshed_at, claimed_until FROM usage_gauge_state WHERE org_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    expect(state.map((s) => s.org_id).sort()).toEqual([...ids].sort());
    expect(state.every((s) => s.refreshed_at === NOV15 && s.claimed_until === 0)).toBe(true);
    expect((await gaugeRows(ids)).map((r) => r.org_id).sort()).toEqual([...ids].sort());
    const again = countQueries(kit().env);
    await usageTick({ ...kit().ctx, env: again.env });
    expect(again.count()).toBe(1);
  });

  it('spends a full slice inside its own budget with the API-call rollup on', async () => {
    kit().clock.set(NOV15);
    await run(db(), 'DELETE FROM usage_gauge_state');
    const real = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    fetchSpy.mockClear();
    try {
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) ids.push((await freshOrg()).orgId);
      const counter = countQueries(kit().env);
      const env = Object.assign(Object.create(counter.env), {
        CF_ANALYTICS_TOKEN: 'tok',
        CF_ACCOUNT_ID: 'acct',
      });
      await usageTick({ ...kit().ctx, env });
      const perOrg = (counter.count() + fetchSpy.mock.calls.length) / ids.length;
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(0);
      expect(perOrg * TICK_SLICE).toBeLessThanOrEqual(TICK_BUDGET);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('soft meters', () => {
  it('rolls up pass updates, scans and webhook deliveries per local day, replacing the day', async () => {
    const o = await freshOrg();
    const pass = await kit().pass({ orgId: o.orgId });
    const day = (d: number, h = 0) => LA(d, h);
    for (const [version, at] of [
      [900, day(14, 3)],
      [901, day(14, 4)],
      [902, day(15, 1)],
    ] as const) {
      await run(
        db(),
        `INSERT INTO pass_versions (pass_id, version, template_version, personalization, cause, created_at)
         VALUES (?, ?, '1', '{}', 'admin', ?)`,
        [pass.id, version, at],
      );
    }
    for (const [i, at, mode] of [
      [1, day(14, 5), 'live'],
      [2, day(15, 2), 'live'],
      [3, day(15, 3), 'test'],
    ] as const) {
      await run(
        db(),
        `INSERT INTO scans (id, org_id, mode, pass_id, actor_type, actor_id, actor_key, idempotency_key, request_hash, method, state, outcome, action_kind, at)
         VALUES (?, ?, ?, ?, 'system', 'system', 'system', ?, 'h', 'manual', 'done', 'ok', 'check_in', ?)`,
        [`sc-${o.orgId}-${i}`, o.orgId, mode, pass.id, `k-${i}`, at],
      );
    }
    await recordPassEvent(kit().ctx, {
      orgId: o.orgId,
      passId: pass.id,
      mode: 'live',
      kind: 'pass.printed',
      at: day(14, 6),
      data: {},
    });
    const ep = await seedEndpoint(db(), { orgId: o.orgId });
    const [feed] = await feedOf(db(), pass.id);
    expect(feed).toBeDefined();
    await run(
      db(),
      `INSERT INTO webhook_deliveries (endpoint_id, event_seq, org_id, mode, state, finished_at)
       VALUES (?, ?, ?, 'live', 'delivered', ?)`,
      [ep, feed?.seq as number, o.orgId, day(15, 4)],
    );
    await closeDays(kit().ctx, o.orgId);
    const meters = () =>
      all<{ meter: string; local_day: string; quantity: number }>(
        db(),
        `SELECT meter, local_day, quantity FROM usage_daily WHERE org_id = ?
         AND meter IN ('pass_updates', 'scans', 'api_calls', 'webhook_deliveries') ORDER BY meter, local_day`,
        [o.orgId],
      );
    const expected = [
      { meter: 'pass_updates', local_day: '2026-11-14', quantity: 2 },
      { meter: 'pass_updates', local_day: '2026-11-15', quantity: 1 },
      { meter: 'scans', local_day: '2026-11-14', quantity: 1 },
      { meter: 'scans', local_day: '2026-11-15', quantity: 1 },
      { meter: 'webhook_deliveries', local_day: '2026-11-15', quantity: 1 },
    ];
    expect(await meters()).toEqual(expected);
    // A second run changes nothing.
    await run(db(), 'UPDATE usage_gauge_state SET claimed_until = 0 WHERE org_id = ?', [o.orgId]);
    await closeDays(kit().ctx, o.orgId);
    expect(await meters()).toEqual(expected);
  });
});

describe('API calls from Analytics Engine', () => {
  const real = globalThis.fetch;
  const rows = (orgId: string) =>
    all<{ local_day: string; quantity: number }>(
      db(),
      "SELECT local_day, quantity FROM usage_daily WHERE org_id = ? AND meter = 'api_calls' ORDER BY local_day",
      [orgId],
    );

  it('does not call out without the token', async () => {
    const o = await freshOrg();
    const spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
    try {
      await closeDays(kit().ctx, o.orgId);
    } finally {
      globalThis.fetch = real;
    }
    expect(spy).not.toHaveBeenCalled();
    expect(await rows(o.orgId)).toEqual([]);
  });

  it('asks the SQL API per local day when the secret exists, and survives a failure', async () => {
    const o = await freshOrg();
    const calls: { url: string; auth: string | null; body: string }[] = [];
    let fail = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        auth: new Headers(init?.headers).get('authorization'),
        body: String(init?.body),
      });
      if (fail) return new Response('no', { status: 500 });
      return Response.json({ data: [{ n: '42' }] });
    }) as typeof fetch;
    const env = Object.assign(Object.create(kit().env), {
      CF_ANALYTICS_TOKEN: 'tok',
      CF_ACCOUNT_ID: 'acct',
    });
    const ctx = { ...kit().ctx, env };
    try {
      await closeDays(ctx, o.orgId);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[0]).toMatchObject({
        url: 'https://api.cloudflare.com/client/v4/accounts/acct/analytics_engine/sql',
        auth: 'Bearer tok',
      });
      expect(calls[0]?.body).toContain(o.orgId);
      // One run asks about the oldest 7 open days, and the gauge does not pass them: nothing is skipped.
      expect((await rows(o.orgId)).length).toBe(calls.length);
      expect(calls.length).toBe(7);
      for (let i = 0; i < 2; i++) {
        await run(db(), 'UPDATE usage_gauge_state SET claimed_until = 0 WHERE org_id = ?', [
          o.orgId,
        ]);
        await closeDays(ctx, o.orgId);
      }
      const started = await all<{ n: number }>(
        db(),
        'SELECT COUNT(*) AS n FROM usage_day_bounds WHERE org_id = ? AND start_ms <= ?',
        [o.orgId, NOV15],
      );
      const stored = await rows(o.orgId);
      expect(stored.length).toBe(started[0]?.n);
      expect(stored.every((r) => r.quantity === 42)).toBe(true);

      fail = true;
      await run(db(), 'UPDATE usage_gauge_state SET claimed_until = 0 WHERE org_id = ?', [o.orgId]);
      await closeDays(ctx, o.orgId);
      expect(await rows(o.orgId)).toEqual(stored);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('apiCallsSql', () => {
  it('counts Live points only and sanitises the org id', () => {
    const sql = apiCallsSql("o'rg-1; DROP", 0, 1000);
    expect(sql).toContain("blob6 = 'live'");
    expect(sql).toContain("blob2 = 'org-1DROP'");
  });

  it('leaves a Test point out: only blob6 = live matches', () => {
    const sql = apiCallsSql('org-1', 0, 1000);
    expect(sql).not.toContain("'test'");
    expect(sql).toMatch(/blob6 = 'live'/);
  });
});
