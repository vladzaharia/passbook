import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import { projectDueOrgs, projectOrg } from './projection.ts';
import { BACKOFF_MS, dueOrgs, storedGrants, writeProjection } from './repo-projection.ts';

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
    [`bsub-${++seq}`, orgId, plan],
  );
  return orgId;
}

async function buy(orgId: string, addonId: string) {
  const id = `bpur-${++seq}`;
  await run(
    db(),
    `INSERT INTO billing_purchases (id, org_id, catalog_version, addon_id, quantity, starts_at, ends_at, status, renews, idempotency_key)
     VALUES (?, ?, 1, ?, 1, 0, NULL, 'active', 0, ?)`,
    [id, orgId, addonId, `bidem-${seq}`],
  );
  return id;
}

const dueIds = async (now = rk.kit.clock.now()) =>
  (await dueOrgs(db(), now, 1000)).map((o) => o.org_id);

describe('back-off and cursor of the projection', () => {
  it('leaves an org whose plan has no preset alone for an hour, then retries', async () => {
    const orgId = await orgOn('standard', 'no-such-plan');
    expect(await dueIds()).toContain(orgId);
    await projectDueOrgs(ctx(), 1000);
    const row = await first<{ projection_failed_at: number | null }>(
      db(),
      'SELECT projection_failed_at FROM org_entitlements WHERE org_id = ?',
      [orgId],
    );
    expect(row?.projection_failed_at).toBe(rk.kit.clock.now());
    expect(await dueIds()).not.toContain(orgId);
    expect(await dueIds(rk.kit.clock.now() + BACKOFF_MS)).toContain(orgId);
  });

  it('retries at once after an admin save, or once a purchase or plan bought after the failure starts', async () => {
    const failed = async () => {
      const orgId = await orgOn('standard', 'no-such-plan');
      await projectDueOrgs(ctx(), 1000);
      expect(await dueIds()).not.toContain(orgId);
      return orgId;
    };
    const t = rk.kit.clock.now();
    const saved = await failed();
    await run(
      db(),
      "UPDATE org_entitlements SET updated_at = ?, updated_by = 'admin-1' WHERE org_id = ?",
      [t + 1, saved],
    );
    // The expiry job bumps updated_at with no person: that alone does not end the back-off.
    const expired = await failed();
    await run(
      db(),
      'UPDATE org_entitlements SET updated_at = ?, updated_by = NULL WHERE org_id = ?',
      [t + 1, expired],
    );
    const bought = await failed();
    await run(
      db(),
      `INSERT INTO billing_purchases (id, org_id, catalog_version, addon_id, quantity, starts_at, ends_at, status, renews, idempotency_key)
       VALUES (?, ?, 1, 'scanners-5', 1, ?, NULL, 'active', 0, ?)`,
      [`bpur-${++seq}`, bought, t + 1, `bidem-${seq}`],
    );
    const moved = await failed();
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
       VALUES (?, ?, 1, 'business', 'month', 'scheduled', ?, 'admin')`,
      [`bsub-${++seq}`, moved, t + 1],
    );
    const before = await dueIds(t);
    expect(before).toContain(saved);
    expect(before).not.toContain(bought);
    expect(before).not.toContain(moved);
    expect(await dueIds(t + 1)).not.toContain(expired);
    const due = await dueIds(t + 1);
    expect(due).toEqual(expect.arrayContaining([saved, bought, moved]));
  });

  it('marks a throwing org and clears the mark when it projects', async () => {
    const orgId = await orgOn('standard');
    await buy(orgId, 'scanners-5');
    await run(
      db(),
      `CREATE TRIGGER backoff_poison BEFORE INSERT ON org_entitlement_grants WHEN NEW.org_id = '${orgId}'
       BEGIN SELECT RAISE(ABORT, 'poison'); END`,
    );
    const c = ctx();
    vi.spyOn(c.log, 'error');
    try {
      await projectDueOrgs(c, 1000);
    } finally {
      await run(db(), 'DROP TRIGGER backoff_poison');
    }
    expect(await dueIds()).not.toContain(orgId);
    expect(await projectOrg(ctx(), orgId)).toBe(true);
    const row = await first<{ projection_failed_at: number | null }>(
      db(),
      'SELECT projection_failed_at FROM org_entitlements WHERE org_id = ?',
      [orgId],
    );
    expect(row?.projection_failed_at).toBeNull();
  });

  it('resumes from the stored cursor, not from module state', async () => {
    const [a, b] = [await orgOn('standard'), await orgOn('standard')];
    await buy(a, 'scanners-5');
    await buy(b, 'scanners-5');
    // Ids made in one clock tick sort at random, and earlier tests leave due orgs behind:
    // the cursor is whichever due org sits right before b.
    const due = (await dueIds()).sort();
    const before = due[due.indexOf(b) - 1] ?? '';
    await writeSystemValue(db(), 'billing.cursor:projection', before, rk.kit.clock.now());
    await projectDueOrgs(ctx(), 1);
    const grants = (o: string) =>
      all(db(), 'SELECT 1 FROM org_entitlement_grants WHERE org_id = ?', [o]);
    expect(await grants(b)).toHaveLength(1);
    expect(await grants(a)).toHaveLength(0);
    expect(await readSystemValue(db(), 'billing.cursor:projection')).toBe(b);
  });
});

describe('the projection write', () => {
  it('writes only the grants that changed', async () => {
    const orgId = await orgOn('standard');
    await buy(orgId, 'scanners-5');
    await buy(orgId, 'remove-footer');
    await projectOrg(ctx(), orgId);
    const stored = await storedGrants(db(), orgId);
    expect(stored.length).toBeGreaterThan(1);
    const [keep, drop] = stored;
    await run(db(), 'UPDATE org_entitlement_grants SET updated_at = 1 WHERE org_id = ?', [orgId]);
    const row = await first<{ revision: number }>(
      db(),
      'SELECT revision FROM org_entitlements WHERE org_id = ?',
      [orgId],
    );
    await writeProjection(ctx(), {
      orgId,
      revision: row?.revision ?? 0,
      now: 5000,
      preset: null,
      grants: stored.slice(0, -1),
      stored: stored.map((r) => ({ ...r, updated_at: 1 })) as typeof stored,
      audit: null,
    });
    const after = await all<{ key: string; updated_at: number }>(
      db(),
      'SELECT key, updated_at FROM org_entitlement_grants WHERE org_id = ?',
      [orgId],
    );
    expect(after).toHaveLength(stored.length - 1);
    expect(after.every((r) => r.updated_at === 1)).toBe(true);
    expect(keep).toBeDefined();
    expect(drop).toBeDefined();
  });

  it('pins the revision on a grant-only write', async () => {
    const orgId = await orgOn('standard');
    await buy(orgId, 'scanners-5');
    const row = await first<{ revision: number }>(
      db(),
      'SELECT revision FROM org_entitlements WHERE org_id = ?',
      [orgId],
    );
    await run(db(), 'UPDATE org_entitlements SET revision = revision + 1 WHERE org_id = ?', [
      orgId,
    ]);
    await expect(
      writeProjection(ctx(), {
        orgId,
        revision: row?.revision ?? 0,
        now: 5000,
        preset: null,
        grants: [],
        stored: [],
        audit: null,
      }),
    ).rejects.toMatchObject({ code: 'ENTITLEMENTS_CHANGED' });
  });
});
