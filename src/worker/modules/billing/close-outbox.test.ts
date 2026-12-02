import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { withProviderDefinitions } from '../../billing/registry.testing.ts';
import { testProvider } from '../../billing/test-provider.testing.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
let restoreProviders: () => void;
afterAll(() => restoreProviders());
beforeAll(async () => {
  rk = await retentionKit();
  restoreProviders = withProviderDefinitions([
    testProvider('tp', { calls: [] }),
    testProvider('tp2', { calls: [] }),
  ]);
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const db = () => rk.kit.env.DB;
let seq = 0;

/** An org admin on a plan with a provider customer ref, so a close has a provider to tell. */
async function orgWithCustomer() {
  rk.kit.clock.set(Date.UTC(2030, 5, 10, 19));
  const admin = await rk.org(['org_admin']);
  await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [admin.orgId]);
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
     VALUES (?, ?, 1, 'standard', 'month', 'active', ?, 'admin')`,
    [`cosub-${++seq}`, admin.orgId, Date.UTC(2030, 5, 1, 7)],
  );
  await run(
    db(),
    `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, created_at, updated_at)
     VALUES (?, ?, 'tp', 'customer', ?, ?, 1, 1)`,
    [`coref-${seq}`, admin.orgId, admin.orgId, `cus_${seq}`],
  );
  return {
    orgId: admin.orgId,
    headers: fake.apiKey({ orgId: admin.orgId, scopes: ['billing:write'] }),
  };
}

const close = (o: { orgId: string; headers: Record<string, string> }) =>
  app.request(
    `/api/v1/orgs/${o.orgId}/billing/close`,
    { method: 'POST', headers: o.headers },
    rk.kit.env,
  );
const outboxOf = (orgId: string) =>
  all<{ provider: string; op: string; subject_id: string; state: string }>(
    db(),
    'SELECT provider, op, subject_id, state FROM billing_outbox WHERE org_id = ?',
    [orgId],
  );

describe('close with a customer ref', () => {
  it('commits the close and its customer.close outbox row through the grant', async () => {
    const o = await orgWithCustomer();
    const res = await close(o);
    expect(res.status).toBe(200);
    expect(await outboxOf(o.orgId)).toEqual([
      { provider: 'tp', op: 'customer.close', subject_id: o.orgId, state: 'pending' },
    ]);
    expect(
      await first(
        db(),
        "SELECT id FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
        [o.orgId],
      ),
    ).toBeNull();
  });

  it('leaves no outbox row when the close batch rolls back', async () => {
    const o = await orgWithCustomer();
    await run(
      db(),
      `CREATE TRIGGER close_outbox_abort BEFORE INSERT ON audit_log WHEN NEW.org_id = '${o.orgId}'
       BEGIN SELECT RAISE(ABORT, 'forced'); END`,
    );
    try {
      expect((await close(o)).status).toBeGreaterThanOrEqual(400);
    } finally {
      await run(db(), 'DROP TRIGGER close_outbox_abort');
    }
    expect(await outboxOf(o.orgId)).toEqual([]);
    expect(
      await first(
        db(),
        "SELECT id FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
        [o.orgId],
      ),
    ).not.toBeNull();
  });

  it('enqueues a second customer.close for a close after a reopen, and one for a retried close', async () => {
    const o = await orgWithCustomer();
    expect((await close(o)).status).toBe(200);
    expect((await close(o)).status).toBeGreaterThanOrEqual(400);
    expect(await outboxOf(o.orgId)).toHaveLength(1);
    await run(
      db(),
      'UPDATE billing_accounts SET billable = 1, revision = revision + 1 WHERE org_id = ?',
      [o.orgId],
    );
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
       VALUES (?, ?, 1, 'standard', 'month', 'active', ?, 'admin')`,
      [`cosub-re-${++seq}`, o.orgId, Date.UTC(2030, 5, 2, 7)],
    );
    expect((await close(o)).status).toBe(200);
    expect(await outboxOf(o.orgId)).toHaveLength(2);
  });

  it('gives each outbox row its own id, apart from the ref ids', async () => {
    const o = await orgWithCustomer();
    await run(
      db(),
      `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, created_at, updated_at)
       VALUES (?, ?, 'tp2', 'customer', ?, ?, 1, 1)`,
      [`coref2-${seq}`, o.orgId, o.orgId, `cus2_${seq}`],
    );
    expect((await close(o)).status).toBe(200);
    const rows = await all<{ id: string }>(db(), 'SELECT id FROM billing_outbox WHERE org_id = ?', [
      o.orgId,
    ]);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
    expect(rows.some((r) => r.id.startsWith('coref'))).toBe(false);
  });
});
