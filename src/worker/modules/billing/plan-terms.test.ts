import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { OrgPlanDto } from '../../../shared/contracts/org-plan.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const read = async (orgId: string, headers: Record<string, string>) =>
  (await (
    await app.request(`/api/v1/orgs/${orgId}/plan`, { headers }, rk.kit.env)
  ).json()) as OrgPlanDto;

async function subscribe(plan: string, interval: 'month' | 'year', version = 1) {
  const admin = await rk.org(['org_admin']);
  await run(
    rk.kit.env.DB,
    'UPDATE billing_subscriptions SET plan_id = ?, interval = ?, catalog_version = ? WHERE org_id = ?',
    [plan, interval, version, admin.orgId],
  );
  return { orgId: admin.orgId, headers: fake.user(admin.userId) };
}

describe('subscription terms on the plan read', () => {
  it('prices the plan for the month and for the year', async () => {
    const m = await subscribe('business', 'month');
    const y = await subscribe('business', 'year');
    const month = (await read(m.orgId, m.headers)).subscription;
    const year = (await read(y.orgId, y.headers)).subscription;
    expect(month).toMatchObject({ planId: 'business', interval: 'month', catalogVersion: 1 });
    expect(month?.priceMinor).toBe(34_900);
    expect(year?.interval).toBe('year');
    expect(year?.priceMinor).toBeGreaterThan(0);
    expect(year?.priceMinor).not.toBe(month?.priceMinor);
    expect(month?.meters).toMatchObject({ passes_issued: { kind: 'blocks' } });
  });

  it.each(['legacy', 'developer', 'enterprise'])('gives no price for %s', async (plan) => {
    const p = await subscribe(plan, 'month');
    const sub = (await read(p.orgId, p.headers)).subscription;
    expect(sub?.planId).toBe(plan);
    expect(sub?.priceMinor).toBeNull();
  });

  it('takes price and meters from the subscription version, not the latest', async () => {
    const { DB } = rk.kit.env;
    await run(
      DB,
      "INSERT INTO catalog_versions (version, status, doc_json, created_at) SELECT 7, 'draft', doc_json, created_at FROM catalog_versions WHERE version = 1",
      [],
    );
    await run(
      DB,
      `INSERT INTO catalog_plans (version, id, name, rank, monthly_minor, annual_minor, sellable, quoted, billable, quote_floor_minor, icon_key)
       SELECT 7, id, name, rank, 99900, 999000, sellable, quoted, billable, quote_floor_minor, icon_key FROM catalog_plans WHERE version = 1 AND id = 'business'`,
      [],
    );
    const old = await subscribe('business', 'month', 1);
    const next = await subscribe('business', 'month', 7);
    expect((await read(old.orgId, old.headers)).subscription?.priceMinor).toBe(34_900);
    const sub = (await read(next.orgId, next.headers)).subscription;
    expect(sub).toMatchObject({ catalogVersion: 7, priceMinor: 99_900, meters: null });
  });

  it('gives the start day in the org zone', async () => {
    const p = await subscribe('starter', 'month');
    const at = Date.UTC(2030, 0, 2, 2, 0, 0);
    await run(rk.kit.env.DB, 'UPDATE billing_subscriptions SET starts_at = ? WHERE org_id = ?', [
      at,
      p.orgId,
    ]);
    clearSettingsCache(rk.kit.env.DB);
    expect((await read(p.orgId, p.headers)).subscription?.startsOn).toBe('2030-01-01');
  });

  it('is null for an org with no active subscription', async () => {
    const p = await subscribe('starter', 'month');
    await run(rk.kit.env.DB, "UPDATE billing_subscriptions SET status = 'ended' WHERE org_id = ?", [
      p.orgId,
    ]);
    expect((await read(p.orgId, p.headers)).subscription).toBeNull();
  });
});
