import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { ENTITLEMENT_KEYS, entitlementDef } from '../../../shared/contracts/entitlements.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { applyGrants, projectDueOrgs, projectOrg } from './projection.ts';
import { valueRanks } from './repo-projection.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
let seq = 0;

/** An org on a preset with a matching active subscription older than its last entitlement write. */
async function orgOn(preset: string) {
  const { orgId } = await rk.org(['org_admin']);
  await run(db(), 'UPDATE org_entitlements SET preset = ?, updated_at = ? WHERE org_id = ?', [
    preset,
    rk.kit.clock.now(),
    orgId,
  ]);
  await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [orgId]);
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
     VALUES (?, ?, 1, ?, 'month', 'active', 0, 'admin')`,
    [`sub-${++seq}`, orgId, preset],
  );
  return orgId;
}

async function buy(orgId: string, addonId: string, quantity = 1, endsAt: number | null = null) {
  await run(
    db(),
    `INSERT INTO billing_purchases (id, org_id, catalog_version, addon_id, quantity, starts_at, ends_at, status, renews, idempotency_key)
     VALUES (?, ?, 1, ?, ?, 0, ?, 'active', 0, ?)`,
    [`pur-${++seq}`, orgId, addonId, quantity, endsAt, `idem-${seq}`],
  );
}

const value = async (orgId: string, key: string) => {
  const row = await first<{ value: string }>(
    db(),
    'SELECT value FROM org_entitlement_values WHERE org_id = ? AND key = ?',
    [orgId, key],
  );
  return row ? JSON.parse(row.value) : undefined;
};

const channelJobs = () =>
  (rk.kit.queue.sent as { kind: string }[]).filter((m) => m.kind === 'channel.entitlement');

describe('projection of packs and features', () => {
  it('a raised preset keeps the pack adding', async () => {
    const orgId = await orgOn('standard');
    const base = await value(orgId, 'scanning.devices');
    await buy(orgId, 'scanners-5');
    expect(await projectOrg(ctx(), orgId)).toBe(true);
    expect(await value(orgId, 'scanning.devices')).toBe(base + 5);
    await run(db(), "UPDATE org_entitlements SET preset = 'business' WHERE org_id = ?", [orgId]);
    const business = await first<{ value: string }>(
      db(),
      "SELECT value FROM entitlement_presets WHERE preset = 'business' AND key = 'scanning.devices'",
    );
    expect(await value(orgId, 'scanning.devices')).toBe(JSON.parse(business?.value ?? '0') + 5);
  });

  it('an override plus a pack adds', async () => {
    const orgId = await orgOn('standard');
    await run(
      db(),
      "INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'scanning.devices', '7', ?)",
      [orgId, rk.kit.clock.now()],
    );
    await buy(orgId, 'scanners-5');
    await projectOrg(ctx(), orgId);
    expect(await value(orgId, 'scanning.devices')).toBe(12);
  });

  it('an expired grant falls back, and the hook removes it', async () => {
    const orgId = await orgOn('standard');
    const base = await value(orgId, 'scanning.devices');
    const endsAt = Date.now() + 3_600_000;
    await buy(orgId, 'scanners-5', 1, endsAt);
    await projectOrg(ctx(), orgId);
    expect(await value(orgId, 'scanning.devices')).toBe(base + 5);
    // The view reads the real clock: an expiry in the real past drops the grant at once.
    await run(db(), 'UPDATE org_entitlement_grants SET expires_at = 1 WHERE org_id = ?', [orgId]);
    expect(await value(orgId, 'scanning.devices')).toBe(base);
    // The hook clears the stored row once the injected clock passes the purchase's end.
    rk.kit.clock.set(endsAt + 1);
    await projectDueOrgs(ctx());
    expect(
      await all(db(), 'SELECT 1 FROM org_entitlement_grants WHERE org_id = ?', [orgId]),
    ).toHaveLength(0);
  });

  it('a raise beats a lower preset and never lowers a higher one', async () => {
    const low = await orgOn('starter');
    await buy(low, 'desk-approvals');
    await buy(low, 'capacity-rules');
    await projectOrg(ctx(), low);
    expect(await value(low, 'scanning.desk')).toBe(1);
    expect(await value(low, 'scanning.rules')).toBe('capacity');
    const high = await orgOn('premium');
    await buy(high, 'desk-approvals');
    await run(
      db(),
      "INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'scanning.rules', '\"basic\"', ?)",
      [high, rk.kit.clock.now()],
    );
    await buy(high, 'capacity-rules');
    await projectOrg(ctx(), high);
    expect(await value(high, 'scanning.rules')).toBe('capacity');
    await run(db(), "UPDATE org_entitlements SET preset = 'premium' WHERE org_id = ?", [high]);
    expect(await value(high, 'scanning.desk')).toBe(1);
  });

  it('a Kiosk walk-ins grant without scanning.selfCheckIn projects off, and on once it is bought', async () => {
    const orgId = await orgOn('starter');
    await buy(orgId, 'kiosk-walk-ins');
    await projectOrg(ctx(), orgId);
    expect(await value(orgId, 'scanning.kioskWalkIn')).toBe(0);
    const held = await first<{ held: number }>(
      db(),
      "SELECT held FROM org_entitlement_grants WHERE org_id = ? AND key = 'scanning.kioskWalkIn'",
      [orgId],
    );
    expect(held?.held).toBe(1);
    await buy(orgId, 'self-check-in');
    await projectOrg(ctx(), orgId);
    expect(await value(orgId, 'scanning.selfCheckIn')).toBe(1);
    expect(await value(orgId, 'scanning.kioskWalkIn')).toBe(1);
  });

  it('applyGrants agrees with the view', async () => {
    const orgId = await orgOn('starter');
    await buy(orgId, 'scanners-5', 2);
    await buy(orgId, 'desk-approvals');
    await buy(orgId, 'capacity-rules');
    await projectOrg(ctx(), orgId);
    const ranks = await valueRanks(db());
    const preset = await all<{ key: string; value: string }>(
      db(),
      "SELECT key, value FROM entitlement_presets WHERE preset = 'starter'",
    );
    const base = Object.fromEntries(preset.map((p) => [p.key, JSON.parse(p.value)]));
    const stored = await all<{
      key: string;
      kind: 'add' | 'raise';
      value: string;
      rank: number;
      expires_at: number | null;
      held: 0 | 1;
    }>(
      db(),
      'SELECT key, kind, value, rank, expires_at, held FROM org_entitlement_grants WHERE org_id = ?',
      [orgId],
    );
    const mine = applyGrants(base, stored, ranks, rk.kit.clock.now());
    for (const key of ENTITLEMENT_KEYS) expect(mine[key], key).toEqual(await value(orgId, key));
  });
});

describe('plan to entitlements', () => {
  it('a plan move flips channels and queues the channel runs', async () => {
    const orgId = await orgOn('trial');
    await run(
      db(),
      "UPDATE billing_subscriptions SET plan_id = 'starter', starts_at = ? WHERE org_id = ?",
      [rk.kit.clock.now() + 1, orgId],
    );
    const sent = channelJobs().length;
    expect(await projectOrg(ctx(), orgId)).toBe(true);
    expect(await value(orgId, 'print')).toBe(1);
    expect(channelJobs().length).toBeGreaterThan(sent);
    expect(await projectOrg(ctx(), orgId)).toBe(false);
  });

  it('the plan-set route reaches the entitlements', async () => {
    const fake = fakeAuth();
    fake.bindSessions(db(), rk.kit.clock);
    fake.bindApiKeys(rk.kit.env, rk.kit.clock);
    const app = createApp({ stores: fake.stores, clock: rk.kit.clock });
    const { orgId } = await rk.org(['org_admin']);
    const root = await rk.platform();
    const res = await app.request(
      `/api/v1/platform/orgs/${orgId}/billing/plan`,
      {
        method: 'POST',
        headers: {
          ...fake.session({
            userId: root.userId,
            roles: ['admin', 'user'],
            authTime: rk.kit.clock.now(),
          }),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ plan: 'business', interval: 'year', note: 'Agreed on a call' }),
      },
      rk.kit.env,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    await projectDueOrgs(ctx());
    const row = await first<{ preset: string }>(
      db(),
      'SELECT preset FROM org_entitlements WHERE org_id = ?',
      [orgId],
    );
    expect(row?.preset).toBe('business');
  });
});

describe('value ranks', () => {
  it('match the registry: every flag and level value has its rank', async () => {
    const ranks = await valueRanks(db());
    for (const key of ENTITLEMENT_KEYS) {
      const def = entitlementDef(key);
      if (def.kind === 'flag') {
        expect(ranks.get(`${key}\u00000`), key).toBe(0);
        expect(ranks.get(`${key}\u00001`), key).toBe(1);
      } else if (def.kind === 'level') {
        def.levels.forEach((l: string, i: number) => {
          expect(ranks.get(`${key}\u0000${JSON.stringify(l)}`), key).toBe(i);
        });
      }
    }
  });
});
