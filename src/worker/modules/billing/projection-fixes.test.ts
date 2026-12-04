import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { ENTITLEMENT_KEYS, entitlementDef } from '../../../shared/contracts/entitlements.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { expireEntitlementOverrides } from '../orgs/entitlement-expiry.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { isOn } from './grants-effective.ts';
import { projectDueOrgs, projectOrg } from './projection.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
let seq = 0;

async function orgOn(preset: string, plan = preset) {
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
    [`fsub-${++seq}`, orgId, plan],
  );
  return orgId;
}

async function buy(orgId: string, addonId: string, endsAt: number | null = null) {
  const id = `fpur-${++seq}`;
  await run(
    db(),
    `INSERT INTO billing_purchases (id, org_id, catalog_version, addon_id, quantity, starts_at, ends_at, status, renews, idempotency_key)
     VALUES (?, ?, 1, ?, 1, 0, ?, 'active', 0, ?)`,
    [id, orgId, addonId, endsAt, `fidem-${seq}`],
  );
  return id;
}

const override = (orgId: string, key: string, value: string, expiresAt: number | null = null) =>
  run(
    db(),
    'INSERT INTO org_entitlement_overrides (org_id, key, value, expires_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    [orgId, key, value, expiresAt, rk.kit.clock.now()],
  );

const audits = async (orgId: string) =>
  (
    await all<{ detail: string }>(
      db(),
      "SELECT detail FROM audit_log WHERE action = 'org.entitlements_update' AND org_id = ? ORDER BY id",
      [orgId],
    )
  ).map(
    (a) =>
      JSON.parse(a.detail) as {
        gap?: boolean;
        changes: Record<string, { from: unknown; to: unknown }>;
      },
  );
const preset = async (orgId: string) =>
  (
    await first<{ preset: string }>(db(), 'SELECT preset FROM org_entitlements WHERE org_id = ?', [
      orgId,
    ])
  )?.preset;
const revision = async (orgId: string) =>
  (
    await first<{ revision: number }>(
      db(),
      'SELECT revision FROM org_entitlements WHERE org_id = ?',
      [orgId],
    )
  )?.revision;

describe('the minute hook', () => {
  it('an org that stays due or fails cannot starve the orgs after it', async () => {
    const [bad, good] = [await orgOn('standard'), await orgOn('trial', 'starter')].sort();
    if (!bad || !good) throw new Error('orgs');
    // The org that sorts first stays due: its plan never fits.
    await run(db(), "UPDATE billing_subscriptions SET plan_id = 'developer' WHERE org_id = ?", [
      bad,
    ]);
    await run(db(), "UPDATE org_entitlements SET preset = 'trial' WHERE org_id = ?", [bad]);
    await run(
      db(),
      "UPDATE billing_subscriptions SET plan_id = 'starter', starts_at = ? WHERE org_id = ?",
      [rk.kit.clock.now() + 1, good],
    );
    await run(db(), "UPDATE org_entitlements SET preset = 'trial' WHERE org_id = ?", [good]);
    const c = ctx();
    const error = vi.spyOn(c.log, 'error');
    for (let i = 0; i < 40 && !(i > 3 && (await preset(good)) === 'starter'); i++)
      await projectDueOrgs(c, 1);
    expect(await preset(good)).toBe('starter');
    expect(await preset(bad)).toBe('trial');
    expect(error).toHaveBeenCalledWith(
      'billing.projection_skipped',
      expect.objectContaining({ orgId: bad, code: 'PLAN_PRESET_MISMATCH' }),
    );
  });

  it('a throwing org is logged and the rest go on', async () => {
    const a = await orgOn('standard');
    const b = await orgOn('standard');
    const [poison, fine] = [a, b].sort();
    await buy(a, 'scanners-5');
    await buy(b, 'scanners-5');
    await run(
      db(),
      `CREATE TRIGGER poison_grant BEFORE INSERT ON org_entitlement_grants WHEN NEW.org_id = '${poison}'
       BEGIN SELECT RAISE(ABORT, 'poison'); END`,
    );
    const c = ctx();
    const error = vi.spyOn(c.log, 'error');
    try {
      await projectDueOrgs(c, 100);
    } finally {
      await run(db(), 'DROP TRIGGER poison_grant');
    }
    expect(error).toHaveBeenCalledWith(
      'billing.projection_failed',
      expect.objectContaining({ orgId: poison, code: 'BILLING_PROJECTION_FAILED' }),
    );
    expect(
      await all(db(), 'SELECT 1 FROM org_entitlement_grants WHERE org_id = ?', [fine]),
    ).toHaveLength(1);
  });

  it('stops starting orgs past its query cap', async () => {
    const orgs = [await orgOn('standard'), await orgOn('standard')];
    for (const o of orgs) await buy(o, 'scanners-5');
    const c = ctx();
    const warn = vi.spyOn(c.log, 'warn');
    await projectDueOrgs(c, 1000, 1);
    expect(warn).toHaveBeenCalledWith(
      'billing.projection_budget',
      expect.objectContaining({ code: 'BILLING_PROJECTION_BUDGET' }),
    );
    await projectDueOrgs(ctx(), 1000);
  });

  it('has an index for purchases by status and start', async () => {
    const row = await first(
      db(),
      "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'billing_purchases_status_starts'",
    );
    expect(row).not.toBeNull();
  });

  it('refuses a plan that does not fit the org type', async () => {
    const fake = fakeAuth();
    fake.bindSessions(db(), rk.kit.clock);
    fake.bindApiKeys(rk.kit.env, rk.kit.clock);
    const { createApp } = await import('../../app.ts');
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
        body: JSON.stringify({ plan: 'developer', interval: 'month' }),
      },
      rk.kit.env,
    );
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('PLAN_ORG_KIND_MISMATCH');
  });

  it('refuses Personal for a normal org, and any other plan for a personal org', async () => {
    const fake = fakeAuth();
    fake.bindSessions(db(), rk.kit.clock);
    fake.bindApiKeys(rk.kit.env, rk.kit.clock);
    const { createApp } = await import('../../app.ts');
    const app = createApp({ stores: fake.stores, clock: rk.kit.clock });
    const root = await rk.platform();
    const { orgId } = await rk.org(['org_admin']);
    const personalId = `porg-${++seq}`;
    await run(
      db(),
      "INSERT INTO orgs (id, slug, name, created_at, updated_at, personal_user_id) VALUES (?, ?, 'P', 1, 1, ?)",
      [personalId, personalId, root.userId],
    );
    await run(
      db(),
      "INSERT INTO org_entitlements (org_id, preset, updated_at) VALUES (?, 'personal', 1)",
      [personalId],
    );
    for (const id of [orgId, personalId])
      await run(
        db(),
        'INSERT OR IGNORE INTO billing_accounts (org_id, payer_org_id, billable, created_at, updated_at) VALUES (?, ?, 0, 0, 0)',
        [id, id],
      );
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
       VALUES (?, ?, 1, 'personal', 'month', 'active', 0, 'admin')`,
      [`psub-${++seq}`, personalId],
    );
    const plan = (id: string, p: string) =>
      app.request(
        `/api/v1/platform/orgs/${id}/billing/plan`,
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
          body: JSON.stringify({ plan: p, interval: 'month' }),
        },
        rk.kit.env,
      );
    const toPersonal = await plan(orgId, 'personal');
    expect(toPersonal.status).toBe(422);
    expect(await toPersonal.text()).toContain('PLAN_ORG_KIND_MISMATCH');
    const away = await plan(personalId, 'standard');
    // The route refuses a personal org's plan outright; the service holds the same rule for any other caller.
    expect(away.status).toBe(403);
    expect(await away.text()).toContain('ORG_PERSONAL');
  });

  it('a plan of Personal on a normal org is logged as a mismatch, not retried into the trigger', async () => {
    const orgId = await orgOn('standard', 'personal');
    const c = ctx();
    const error = vi.spyOn(c.log, 'error');
    await expect(projectOrg(c, orgId)).resolves.toBe(false);
    expect(await preset(orgId)).toBe('standard');
    expect(error).toHaveBeenCalledWith(
      'billing.projection_skipped',
      expect.objectContaining({ orgId, code: 'PLAN_PRESET_MISMATCH' }),
    );
  });
});

describe('journaling writers share the grant resolver', () => {
  it('an override that expires journals from and to values with the pack on top', async () => {
    const orgId = await orgOn('standard');
    const at = rk.kit.clock.now() + 1000;
    await override(orgId, 'scanning.devices', '7', at);
    await buy(orgId, 'scanners-5');
    await projectOrg(ctx(), orgId);
    rk.kit.clock.set(at + 1);
    await expireEntitlementOverrides(ctx());
    const last = (await audits(orgId)).at(-1);
    expect(last?.changes['scanning.devices']).toMatchObject({ from: 12 });
    expect(last?.changes['scanning.devices']?.to).not.toBe(5);
    const base = await first<{ value: string }>(
      db(),
      "SELECT value FROM entitlement_presets WHERE preset = 'standard' AND key = 'scanning.devices'",
    );
    expect(last?.changes['scanning.devices']?.to).toBe(Number(base?.value) + 5);
  });

  it('an override expiry that turns off a required key holds the grant at once', async () => {
    const orgId = await orgOn('starter');
    const at = rk.kit.clock.now() + 1000;
    await override(orgId, 'scanning.selfCheckIn', '1', at);
    await buy(orgId, 'kiosk-walk-ins');
    await projectOrg(ctx(), orgId);
    const held = () =>
      first<{ held: number }>(
        db(),
        "SELECT held FROM org_entitlement_grants WHERE org_id = ? AND key = 'scanning.kioskWalkIn'",
        [orgId],
      );
    expect((await held())?.held).toBe(0);
    rk.kit.clock.set(at + 1);
    await expireEntitlementOverrides(ctx());
    expect((await held())?.held).toBe(1);
  });

  it('the projection and the expiry job in one tick journal the change once', async () => {
    const orgId = await orgOn('standard');
    const at = rk.kit.clock.now() + 1000;
    await override(orgId, 'scanning.devices', '7', at);
    await buy(orgId, 'scanners-5');
    await projectOrg(ctx(), orgId);
    await buy(orgId, 'scanners-5');
    rk.kit.clock.set(at + 1);
    await projectOrg(ctx(), orgId);
    await expireEntitlementOverrides(ctx());
    const base = await first<{ value: string }>(
      db(),
      "SELECT value FROM entitlement_presets WHERE preset = 'standard' AND key = 'scanning.devices'",
    );
    const ends = (await audits(orgId)).filter(
      (a) => a.changes['scanning.devices']?.to === Number(base?.value) + 10,
    );
    expect(ends).toHaveLength(1);
  });

  it('a renewal that moves only the end date stores the grant with no revision and no audit row', async () => {
    const orgId = await orgOn('standard');
    const id = await buy(orgId, 'scanners-5', Date.now() + 3_600_000);
    await projectOrg(ctx(), orgId);
    const rev = await revision(orgId);
    const rows = (await audits(orgId)).length;
    await run(db(), 'UPDATE billing_purchases SET ends_at = ? WHERE id = ?', [
      Date.now() + 7_200_000,
      id,
    ]);
    expect(await projectOrg(ctx(), orgId)).toBe(true);
    expect(await revision(orgId)).toBe(rev);
    expect((await audits(orgId)).length).toBe(rows);
    const g = await first<{ expires_at: number }>(
      db(),
      'SELECT expires_at FROM org_entitlement_grants WHERE org_id = ?',
      [orgId],
    );
    expect(g?.expires_at).toBeGreaterThan(Date.now() + 3_700_000);
  });

  it('journals a gap and skips a footer a starter plan may not drop', async () => {
    const orgId = await orgOn('standard');
    await run(
      db(),
      "UPDATE entitlement_preset_meta SET revision = revision + 3 WHERE preset = 'standard'",
    );
    await buy(orgId, 'scanners-5');
    await projectOrg(ctx(), orgId);
    await run(
      db(),
      "UPDATE entitlement_preset_meta SET revision = revision - 3 WHERE preset = 'standard'",
    );
    expect((await audits(orgId)).at(-1)?.gap).toBe(true);

    const starter = await orgOn('starter');
    await override(starter, 'brand.mark', '"none"');
    await buy(starter, 'scanners-5');
    const c = ctx();
    const error = vi.spyOn(c.log, 'error');
    expect(await projectOrg(c, starter)).toBe(false);
    expect(error).toHaveBeenCalledWith(
      'billing.projection_skipped',
      expect.objectContaining({ code: 'FOOTER_REQUIRED' }),
    );
  });
});

describe('a footer grant on a plan that keeps the footer', () => {
  it('moves the preset, holds the grant and projects the other packs', async () => {
    const orgId = await orgOn('standard');
    await buy(orgId, 'remove-footer');
    await projectOrg(ctx(), orgId);
    const mark = () =>
      first<{ value: string }>(
        db(),
        "SELECT value FROM org_entitlement_values WHERE org_id = ? AND key = 'brand.mark'",
        [orgId],
      );
    expect(JSON.parse((await mark())?.value ?? '')).toBe('none');
    await run(db(), "UPDATE billing_subscriptions SET plan_id = 'starter' WHERE org_id = ?", [
      orgId,
    ]);
    await buy(orgId, 'scanners-5');
    const c = ctx();
    const error = vi.spyOn(c.log, 'error');
    expect(await projectOrg(c, orgId)).toBe(true);
    expect(error).not.toHaveBeenCalled();
    const e = await first<{ preset: string }>(
      db(),
      'SELECT preset FROM org_entitlements WHERE org_id = ?',
      [orgId],
    );
    expect(e?.preset).toBe('starter');
    const held = await all<{ key: string; held: number }>(
      db(),
      'SELECT key, held FROM org_entitlement_grants WHERE org_id = ?',
      [orgId],
    );
    expect(held.find((g) => g.key === 'brand.mark')?.held).toBe(1);
    expect(held.some((g) => g.key !== 'brand.mark' && g.held === 0)).toBe(true);
    expect(JSON.parse((await mark())?.value ?? '')).not.toBe('none');
  });
});

describe('isOn', () => {
  it('uses the off value of the key kind', () => {
    for (const key of ENTITLEMENT_KEYS) {
      const def = entitlementDef(key);
      if (def.kind === 'level' && def.levels[0] === 'off') {
        expect(isOn(key, 'off'), key).toBe(false);
        expect(isOn(key, def.levels[1] ?? 'off'), key).toBe(true);
      }
    }
    expect(isOn('print', 0)).toBe(false);
    expect(isOn('print', 1)).toBe(true);
    expect(isOn('brand.mark', 'none')).toBe(true);
  });
});
