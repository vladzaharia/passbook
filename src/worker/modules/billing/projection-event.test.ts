import { beforeAll, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { syncOrgUsage } from '../usage/usage-daily.ts';
import { projectOrg } from './projection.ts';
import { dueOrgs } from './repo-projection.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);
const db = () => rk.kit.env.DB;
let seq = 0;

async function org(zone: string, doorDays: string[], size = 'S') {
  const { orgId } = await rk.org(['org_admin']);
  await run(db(), 'UPDATE org_entitlements SET preset = ?, updated_at = 1 WHERE org_id = ?', [
    'standard',
    orgId,
  ]);
  await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [orgId]);
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
     VALUES (?, ?, 1, 'standard', 'month', 'active', 0, 'admin')`,
    [`esub-${++seq}`, orgId],
  );
  await run(
    db(),
    `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', ?, 1)
     ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
    [`org:${orgId}`, JSON.stringify(zone)],
  );
  clearSettingsCache(db());
  const id = `eev-${++seq}`;
  await run(
    db(),
    `INSERT INTO event_passes (id, org_id, catalog_version, size, status, on_sale_from, starts_at, ends_at, fee_minor, accepted_total_minor, created_at, idempotency_key)
     VALUES (?, ?, 1, ?, 'active', 0, 0, ?, 0, 0, 0, ?)`,
    [id, orgId, size, Date.UTC(2031, 0, 1), `ek-${id}`],
  );
  for (const day of doorDays)
    await run(
      db(),
      "INSERT INTO event_pass_bindings (event_pass_id, org_id, kind, ref) VALUES (?, ?, 'door_day', ?)",
      [id, orgId, day],
    );
  return { orgId, id };
}

const grants = (orgId: string) =>
  all<{ key: string; value: string; source_id: string; expires_at: number }>(
    db(),
    "SELECT key, value, source_id, expires_at FROM org_entitlement_grants WHERE org_id = ? AND source_id LIKE 'event:%' ORDER BY key",
    [orgId],
  );
/** Usage periods and days from the clock's month on, as the usage sync makes them for a new org. */
const syncUsage = async (orgId: string) => {
  await run(db(), 'DELETE FROM usage_day_bounds WHERE org_id = ?', [orgId]);
  await run(db(), 'DELETE FROM usage_periods WHERE org_id = ?', [orgId]);
  await syncOrgUsage(jobCtxOf(rk.kit), orgId);
};
const at = async (orgId: string, ms: number) => {
  rk.kit.clock.set(ms);
  await projectOrg(jobCtxOf(rk.kit), orgId);
};

describe('door-day grants', () => {
  it('open and close at local midnight in the org zone, across a spring-forward day', async () => {
    // Door day 10 March 2030 in Los Angeles: 08:00Z to 07:00Z next day (23 hours).
    const o = await org('America/Los_Angeles', ['2030-03-10']);
    const opens = Date.UTC(2030, 2, 10, 8);
    const closes = Date.UTC(2030, 2, 11, 7);
    await at(o.orgId, opens - 1);
    expect(await grants(o.orgId)).toEqual([]);
    await at(o.orgId, opens);
    const rows = await grants(o.orgId);
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(byKey['scanning.devices']).toBe('15');
    expect(byKey['scanning.staff']).toBe('25');
    // Backstage's door features ride along for the day.
    expect(byKey['scanning.desk']).toBe('1');
    expect(byKey['scanning.rules']).toBe('"capacity"');
    expect(
      rows.every((r) => r.source_id === `event:${o.id}:2030-03-10` && r.expires_at === closes),
    ).toBe(true);
    await at(o.orgId, closes - 1);
    expect((await grants(o.orgId)).length).toBeGreaterThan(2);
    await at(o.orgId, closes);
    expect(await grants(o.orgId)).toEqual([]);
  });

  it('is due when a door day opens, and not before', async () => {
    const o = await org('Pacific/Auckland', ['2030-06-10']);
    // Auckland is UTC+12 in June: 10 June starts at 12:00Z on 9 June.
    const opens = Date.UTC(2030, 5, 9, 12);
    rk.kit.clock.set(opens - 3_600_000);
    await syncUsage(o.orgId);
    const due = async (now: number) =>
      (await dueOrgs(db(), now, 1000)).some((d) => d.org_id === o.orgId);
    expect(await due(opens - 1)).toBe(false);
    expect(await due(opens)).toBe(true);
    await at(o.orgId, opens);
    expect(await due(opens + 60_000)).toBe(false);
  });

  it('opens on the usage day after a zone change, so it is not picked again', async () => {
    const o = await org('Pacific/Auckland', ['2030-06-10']);
    const opens = Date.UTC(2030, 5, 9, 12);
    rk.kit.clock.set(opens - 3_600_000);
    await syncUsage(o.orgId);
    await run(db(), "UPDATE settings SET value = ? WHERE scope = ? AND key = 'org.timeZone'", [
      JSON.stringify('America/Los_Angeles'),
      `org:${o.orgId}`,
    ]);
    clearSettingsCache(db());
    await at(o.orgId, opens);
    const rows = await grants(o.orgId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.expires_at === opens + 86_400_000)).toBe(true);
    expect((await dueOrgs(db(), opens + 60_000, 1000)).some((d) => d.org_id === o.orgId)).toBe(
      false,
    );
  });
});
