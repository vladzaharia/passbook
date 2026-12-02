import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { closeDays } from './gauge.ts';
import { claimOrg, LEASE_MS, orgsDueForGauge, releaseOrg } from './repo-gauge.ts';
import { syncOrgUsage } from './usage-daily.ts';

const NOV15 = Date.UTC(2026, 10, 15, 20, 0, 0);
/** Hour `hour` of a Los Angeles local day in November 2026. */
const LA = (day: number, hour = 0) => Date.UTC(2026, 10, day, 8 + hour);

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

const unlease = (orgId: string) =>
  run(db(), 'UPDATE usage_gauge_state SET claimed_until = 0 WHERE org_id = ?', [orgId]);

const meter = (orgId: string, m: string) =>
  all<{ local_day: string; quantity: number }>(
    db(),
    'SELECT local_day, quantity FROM usage_daily WHERE org_id = ? AND meter = ? ORDER BY local_day',
    [orgId, m],
  );

const addScan = (orgId: string, passId: string, id: string, at: number) =>
  run(
    db(),
    `INSERT INTO scans (id, org_id, mode, pass_id, actor_type, actor_id, actor_key, idempotency_key, request_hash, method, state, outcome, action_kind, at)
     VALUES (?, ?, 'live', ?, 'system', 'system', 'system', ?, 'h', 'manual', 'done', 'ok', 'check_in', ?)`,
    [id, orgId, passId, `k-${id}`, at],
  );

describe('soft meters replace the day', () => {
  it('reads zero for an open day whose source rows are gone', async () => {
    const o = await freshOrg();
    const pass = await kit().pass({ orgId: o.orgId });
    await addScan(o.orgId, pass.id, `gone-${o.orgId}`, LA(15, 2));
    await closeDays(kit().ctx, o.orgId);
    expect(await meter(o.orgId, 'scans')).toEqual([{ local_day: '2026-11-15', quantity: 1 }]);
    await run(db(), 'DELETE FROM scans WHERE id = ?', [`gone-${o.orgId}`]);
    await unlease(o.orgId);
    await closeDays(kit().ctx, o.orgId);
    expect(await meter(o.orgId, 'scans')).toEqual([]);
  });

  it('counts template reissues but not re-signs as pass updates', async () => {
    const o = await freshOrg();
    const pass = await kit().pass({ orgId: o.orgId });
    for (const [version, cause] of [
      [910, 'admin'],
      [911, 'resign'],
      [912, 'template_upgrade'],
      [913, 'api'],
    ] as const) {
      await run(
        db(),
        `INSERT INTO pass_versions (pass_id, version, template_version, personalization, cause, created_at)
         VALUES (?, ?, '1', '{}', ?, ?)`,
        [pass.id, version, cause, LA(14, 3)],
      );
    }
    await closeDays(kit().ctx, o.orgId);
    expect(await meter(o.orgId, 'pass_updates')).toEqual([
      { local_day: '2026-11-14', quantity: 3 },
    ]);
  });
});

describe('gauge lease', () => {
  it('a run that overran its lease leaves the next run lease alone', async () => {
    const o = await freshOrg();
    const first_ = await claimOrg(db(), o.orgId, NOV15);
    expect(first_).toBe(NOV15 + LEASE_MS);
    expect(await claimOrg(db(), o.orgId, NOV15 + 1)).toBeNull();
    const later = NOV15 + LEASE_MS;
    const second = await claimOrg(db(), o.orgId, later);
    expect(second).toBe(later + LEASE_MS);
    await releaseOrg(db(), o.orgId, later + 10, first_ as number);
    const state = await first<{ claimed_until: number }>(
      db(),
      'SELECT claimed_until FROM usage_gauge_state WHERE org_id = ?',
      [o.orgId],
    );
    expect(state?.claimed_until).toBe(second);
    await releaseOrg(db(), o.orgId, later + 20, second as number);
    expect(await claimOrg(db(), o.orgId, later + 30)).toBe(later + 30 + LEASE_MS);
  });
});

describe('a closed org', () => {
  it('stays due until the days before it closed are final, and no longer', async () => {
    const o = await freshOrg();
    await closeDays(kit().ctx, o.orgId);
    await run(db(), 'UPDATE orgs SET closed_at = ? WHERE id = ?', [LA(15, 6), o.orgId]);
    const due = async (at: number) => (await orgsDueForGauge(db(), at, 1000)).includes(o.orgId);
    expect(await due(NOV15 + 3_600_000)).toBe(false);
    expect(await due(LA(16, 2))).toBe(true);
    kit().clock.set(LA(16, 2));
    await closeDays(kit().ctx, o.orgId);
    expect(await due(LA(17, 2))).toBe(false);
  });
});

describe('API calls from Analytics Engine', () => {
  const real = globalThis.fetch;
  const withToken = () => ({
    ...kit().ctx,
    env: Object.assign(Object.create(kit().env), {
      CF_ANALYTICS_TOKEN: 'tok',
      CF_ACCOUNT_ID: 'acct',
    }),
  });

  it('bounds each query with a timeout', async () => {
    const o = await freshOrg();
    const signals: (AbortSignal | null | undefined)[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal);
      return Response.json({ data: [{ n: '1' }] });
    }) as typeof fetch;
    try {
      await closeDays(withToken(), o.orgId);
    } finally {
      globalThis.fetch = real;
    }
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it('leaves the day after a short run alone', async () => {
    const o = await freshOrg();
    const days = await all<{ local_day: string; start_ms: number }>(
      db(),
      'SELECT local_day, start_ms FROM usage_day_bounds WHERE org_id = ? AND start_ms <= ? ORDER BY start_ms',
      [o.orgId, NOV15],
    );
    expect(days.length).toBeGreaterThan(8);
    const after = days[7] as { local_day: string; start_ms: number };
    const pass = await kit().pass({ orgId: o.orgId });
    await addScan(o.orgId, pass.id, `after-${o.orgId}`, after.start_ms + 7_200_000);
    await run(
      db(),
      "INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback) VALUES (?, 'scans', ?, 1, 0)",
      [o.orgId, after.local_day],
    );
    globalThis.fetch = (async () => Response.json({ data: [] })) as typeof fetch;
    try {
      await closeDays(withToken(), o.orgId);
    } finally {
      globalThis.fetch = real;
    }
    expect(await meter(o.orgId, 'scans')).toEqual([{ local_day: after.local_day, quantity: 1 }]);
  });

  it('stops the run at a refused token instead of failing every day', async () => {
    const o = await freshOrg();
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response('no', { status: 401 });
    }) as typeof fetch;
    try {
      await closeDays(withToken(), o.orgId);
    } finally {
      globalThis.fetch = real;
    }
    expect(calls).toBe(1);
    expect(await meter(o.orgId, 'api_calls')).toEqual([]);
  });
});
