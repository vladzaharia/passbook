import { beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { projectOrg } from './projection.ts';
import { setOrgPlan } from './service-accounts.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
let seq = 0;

async function personalOrg(plan: string) {
  const root = await rk.platform();
  const orgId = `pporg-${++seq}`;
  await run(
    db(),
    "INSERT INTO orgs (id, slug, name, created_at, updated_at, personal_user_id) VALUES (?, ?, 'P', 1, 1, ?)",
    [orgId, orgId, root.userId],
  );
  await run(
    db(),
    "INSERT INTO org_entitlements (org_id, preset, updated_at) VALUES (?, 'personal', 1)",
    [orgId],
  );
  await run(
    db(),
    'INSERT OR IGNORE INTO billing_accounts (org_id, payer_org_id, billable, created_at, updated_at) VALUES (?, ?, 0, 0, 0)',
    [orgId, orgId],
  );
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
     VALUES (?, ?, 1, ?, 'month', 'active', 0, 'admin')`,
    [`ppsub-${++seq}`, orgId, plan],
  );
  return { orgId, userId: root.userId };
}

describe('a personal org and the plans', () => {
  it('the service refuses any plan but Personal, whatever the route does first', async () => {
    const { orgId, userId } = await personalOrg('personal');
    const c = ctx();
    await expect(
      setOrgPlan(
        c,
        { type: 'user', id: userId },
        orgId,
        { plan: 'standard', interval: 'month' },
        { userId, sessionId: 'session-1' },
      ),
    ).rejects.toMatchObject({ code: 'PLAN_ORG_KIND_MISMATCH' });
  });

  it('a subscription that says standard is logged as a mismatch and skipped; the preset stays personal', async () => {
    const { orgId } = await personalOrg('standard');
    const c = ctx();
    const error = vi.spyOn(c.log, 'error');
    await expect(projectOrg(c, orgId)).resolves.toBe(false);
    const row = await db()
      .prepare('SELECT preset FROM org_entitlements WHERE org_id = ?')
      .bind(orgId)
      .first<{ preset: string }>();
    expect(row?.preset).toBe('personal');
    expect(error).toHaveBeenCalledWith(
      'billing.projection_skipped',
      expect.objectContaining({ orgId, code: 'PLAN_PRESET_MISMATCH' }),
    );
  });
});
