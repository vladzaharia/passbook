import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { syncOrgUsage } from './usage-daily.ts';

const NOV15 = Date.UTC(2026, 10, 15, 20, 0, 0);
const BASE = 'https://wallet.test/api/v1';

let rk: RetentionKit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
let orgId: string;
let otherId: string;
beforeAll(async () => {
  rk = await retentionKit();
  const kit = rk.kit;
  const a = await rk.org();
  const b = await rk.org();
  orgId = a.orgId;
  otherId = b.orgId;
  // A zone ahead of UTC: Nov 30 23:30 in Auckland is Nov 30 10:30 UTC, and Dec 1 00:30 local is still Nov 30 UTC.
  await run(
    kit.env.DB,
    `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', ?, 1)
     ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
    [`org:${orgId}`, JSON.stringify('Pacific/Auckland')],
  );
  clearSettingsCache(kit.env.DB);
  kit.clock.set(NOV15);
  await syncOrgUsage(kit.ctx, orgId);
  await syncOrgUsage(kit.ctx, otherId);
  const seed = (org: string, meter: string, day: string, q: number) =>
    run(
      kit.env.DB,
      'INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, ?, ?, ?)',
      [org, meter, day, q],
    );
  await seed(orgId, 'passes_issued', '2026-11-15', 4);
  await seed(orgId, 'passes_issued', '2026-11-16', 1);
  await seed(otherId, 'passes_issued', '2026-11-15', 99);
  await run(
    kit.env.DB,
    `INSERT INTO usage_gauge_daily (org_id, meter, local_day, value, final, computed_at)
     VALUES (?, 'live_passes', '2026-11-15', 7, 1, 1), (?, 'live_passes', '2026-11-16', 9, 0, 1)`,
    [orgId, orgId],
  );
  auth = await setupTenantTestAuth(kit, [orgId]);
  app = createApp({ stores: auth.stores, clock: kit.clock });
}, 30_000);

const get = (path: string, headers: Record<string, string>) =>
  app.request(`${BASE}${path}`, { headers }, rk.kit.env);
const key = (scopes = ['org:read'], mode: 'live' | 'test' = 'live', org = orgId) =>
  auth.apiKey({ orgId: org, scopes: scopes as never, mode });

describe('GET /orgs/{id}/usage', () => {
  it('totals counted meters and reads the gauge as its busiest day, in the org zone', async () => {
    const res = await get(`/orgs/${orgId}/usage?period=2026-11`, await key());
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      period: string;
      timeZone: string;
      meters: { meter: string; kind: string; value: number }[];
    };
    expect(body).toMatchObject({ period: '2026-11', timeZone: 'Pacific/Auckland' });
    const by = Object.fromEntries(body.meters.map((m) => [m.meter, m]));
    expect(by.passes_issued).toMatchObject({ kind: 'total', value: 5 });
    expect(by.live_passes).toMatchObject({ kind: 'peak', value: 9 });
    expect(by.emails?.value).toBe(0);
  });

  it('defaults to the current period', async () => {
    const res = await get(`/orgs/${orgId}/usage`, await key());
    expect(((await res.json()) as { period: string }).period).toBe('2026-11');
  });

  it('refuses a period that is not a YYYY-MM key', async () => {
    for (const bad of ['2026-13', '2026-1', '2026-11-01', '1700000000000', '2026-11T00:00Z']) {
      const res = await get(`/orgs/${orgId}/usage?period=${bad}`, await key());
      expect(res.status, bad).toBe(422);
    }
  });

  it('answers 404 for a period with no usage', async () => {
    const res = await get(`/orgs/${orgId}/usage?period=2019-01`, await key());
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe('USAGE_PERIOD_NOT_FOUND');
  });

  it('answers 404 for another organization, as for an unknown one', async () => {
    const other = await get(`/orgs/${otherId}/usage`, await key());
    const unknown = await get('/orgs/nope/usage', await key());
    expect(other.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(((await other.json()) as { code: string }).code).toBe('ORG_NOT_FOUND');
  });

  it('refuses a key without org:read', async () => {
    const res = await get(`/orgs/${orgId}/usage`, await key(['passes:read']));
    expect(res.status).toBe(403);
  });

  it('shows a Test key nothing: meters are stored for Live only', async () => {
    const res = await get(`/orgs/${orgId}/usage`, await key(['org:read'], 'test'));
    expect(res.status).toBe(200);
    const { meters } = (await res.json()) as { meters: { value: number }[] };
    expect(meters.every((m) => m.value === 0)).toBe(true);
  });
});

describe('GET /orgs/{id}/usage/daily', () => {
  it('lists every local day of the period, zero where nothing was counted', async () => {
    const res = await get(
      `/orgs/${orgId}/usage/daily?meter=passes_issued&period=2026-11`,
      await key(),
    );
    expect(res.status).toBe(200);
    const { days } = (await res.json()) as { days: { day: string; value: number }[] };
    const map = Object.fromEntries(days.map((d) => [d.day, d.value]));
    expect(map['2026-11-15']).toBe(4);
    expect(map['2026-11-16']).toBe(1);
    expect(map['2026-11-17'] ?? 0).toBe(0);
    expect(days.every((d) => d.day.startsWith('2026-11-'))).toBe(true);
  });

  it('reads the gauge per day', async () => {
    const res = await get(
      `/orgs/${orgId}/usage/daily?meter=live_passes&period=2026-11`,
      await key(),
    );
    const { days } = (await res.json()) as { days: { day: string; value: number }[] };
    expect(days.find((d) => d.day === '2026-11-16')?.value).toBe(9);
  });

  it('validates the meter and the period', async () => {
    expect((await get(`/orgs/${orgId}/usage/daily?meter=bogus`, await key())).status).toBe(422);
    expect((await get(`/orgs/${orgId}/usage/daily`, await key())).status).toBe(422);
    expect(
      (await get(`/orgs/${orgId}/usage/daily?meter=emails&period=2026-00`, await key())).status,
    ).toBe(422);
  });

  it('answers 404 for another organization and zeros for a Test key', async () => {
    expect((await get(`/orgs/${otherId}/usage/daily?meter=emails`, await key())).status).toBe(404);
    const res = await get(
      `/orgs/${orgId}/usage/daily?meter=passes_issued&period=2026-11`,
      await key(['org:read'], 'test'),
    );
    const { days } = (await res.json()) as { days: { value: number }[] };
    expect(days.every((d) => d.value === 0)).toBe(true);
  });
});

describe('platform reads', () => {
  const fake = fakeAuth();
  const platformApp = () => createApp({ stores: fake.stores, clock: rk.kit.clock });
  const call = (path: string, headers: Record<string, string>) =>
    platformApp().request(`${BASE}/platform${path}`, { headers }, rk.kit.env);

  it('reads any org with platform:read', async () => {
    const res = await call(`/orgs/${otherId}/usage?period=2026-11`, fake.platformKey());
    expect(res.status).toBe(200);
    const { meters } = (await res.json()) as { meters: { meter: string; value: number }[] };
    expect(meters.find((m) => m.meter === 'passes_issued')?.value).toBe(99);
  });

  it('answers 404 for an unknown org and refuses a tenant key', async () => {
    expect((await call('/orgs/nope/usage', fake.platformKey())).status).toBe(404);
    const tenant = fake.apiKey({ orgId, scopes: ['org:read'] });
    expect((await call(`/orgs/${orgId}/usage`, tenant)).status).toBeGreaterThanOrEqual(403);
  });
});
