import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { computeOverage, PRE_PAUSE_HOOKS } from './overage.ts';
import { ALERT_SUPPRESSORS } from './overage-alerts.ts';
import { readBillingProjection, readOverageCap, setOverageCap } from './service-overage.ts';

const DAY = 86_400_000;
const mocks = vi.hoisted(() => ({ month: { startMs: 0, endMs: 0 }, issued: 0 }));

vi.mock('../usage/read.ts', () => ({
  readUsage: async () => ({
    ...mocks.month,
    meters: [
      { meter: 'live_passes', kind: 'peak', value: 0 },
      { meter: 'passes_issued', kind: 'total', value: mocks.issued },
      { meter: 'emails', kind: 'total', value: 0 },
    ],
  }),
}));
vi.mock('../delivery/mailer.ts', () => ({
  createEmailBindingMailer: () => ({ send: async () => ({ messageId: 'm' }) }),
}));

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);
const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
const actor = { type: 'system' as const, id: null };
let seq = 0;
const authorities = new Map<string, Awaited<ReturnType<RetentionKit['org']>>['authority']>();

const authorityOf = (orgId: string) => {
  const authority = authorities.get(orgId);
  if (!authority) throw new Error('Org fixture missing');
  return authority;
};

beforeEach(() => {
  const wall = Date.now();
  mocks.month = { startMs: wall - 10 * DAY, endMs: wall + 20 * DAY };
  mocks.issued = 0;
  PRE_PAUSE_HOOKS.length = 0;
  ALERT_SUPPRESSORS.length = 0;
});

async function starterOrg() {
  const { orgId, authority } = await rk.org(['org_admin']);
  authorities.set(orgId, authority);
  await run(db(), 'UPDATE org_entitlements SET preset = ?, updated_at = ? WHERE org_id = ?', [
    'starter',
    rk.kit.clock.now(),
    orgId,
  ]);
  await run(db(), 'UPDATE billing_accounts SET billable = 1 WHERE org_id = ?', [orgId]);
  await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [orgId]);
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
     VALUES (?, ?, 1, 'starter', 'month', 'active', 0, 'admin')`,
    [`oa-sub-${++seq}`, orgId],
  );
  return orgId;
}

describe('overage cap api', () => {
  it('reads the default cap, and a raise lifts the pause at once', async () => {
    const orgId = await starterOrg();
    mocks.issued = 5000 + 20_000;
    const at = await readOverageCap(ctx(), orgId);
    expect(at).toMatchObject({
      capMinor: null,
      effectiveCapMinor: 14_900,
      extrasMinor: 14_900,
      percent: 100,
      alertLevel: 0,
      paused: true,
      planId: 'starter',
    });
    const raised = await setOverageCap(ctx(), actor, authorityOf(orgId), {
      capMinor: 30_000,
      alerts: true,
    });
    expect(raised).toMatchObject({ capMinor: 30_000, effectiveCapMinor: 30_000, paused: false });
    expect(raised.extrasMinor).toBe(20_000);
    const lowered = await setOverageCap(ctx(), actor, authorityOf(orgId), {
      capMinor: null,
      alerts: false,
    });
    expect(lowered).toMatchObject({ paused: true, alerts: false });
  });

  it('runs pre-pause hooks once on the pause, never on a read or a no-op save', async () => {
    const orgId = await starterOrg();
    const calls: number[] = [];
    PRE_PAUSE_HOOKS.push(async (_c, input) => {
      calls.push(input.capMinor);
      return false;
    });
    mocks.issued = 5000 + 20_000;
    await readOverageCap(ctx(), orgId);
    await setOverageCap(ctx(), actor, authorityOf(orgId), { capMinor: null, alerts: true });
    expect(calls).toEqual([]);
    await computeOverage(ctx(), orgId);
    expect(calls).toEqual([14_900]);
    await readOverageCap(ctx(), orgId);
    await setOverageCap(ctx(), actor, authorityOf(orgId), { capMinor: null, alerts: true });
    await computeOverage(ctx(), orgId);
    expect(calls).toEqual([14_900]);
  });

  it('projects the month on the plan', async () => {
    const orgId = await starterOrg();
    mocks.issued = 5000 + 14_000;
    const p = await readBillingProjection(ctx(), orgId);
    expect(p).toMatchObject({
      planId: 'starter',
      totalMinor: 17_900,
      extrasMinor: 14_000,
      capMinor: 14_900,
    });
    expect(p.lines.length).toBeGreaterThan(1);
  });

  it('is empty for a non-billable org', async () => {
    const { orgId, authority } = await rk.org(['org_admin']);
    authorities.set(orgId, authority);
    expect(await readBillingProjection(ctx(), orgId)).toMatchObject({
      planId: null,
      totalMinor: 0,
      lines: [],
    });
    expect(await readOverageCap(ctx(), orgId)).toMatchObject({
      planId: expect.any(String),
      paused: false,
      percent: 0,
    });
  });
});

describe('overage cap routes', () => {
  const fake = fakeAuth();
  const app = () => createApp({ stores: fake.stores, clock: rk.kit.clock });
  const call = (method: string, orgId: string, headers: Record<string, string>, body?: unknown) =>
    app().request(
      `/api/v1/orgs/${orgId}/billing/overage-cap`,
      {
        method,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      rk.kit.env,
    );
  const session = (userId: string) =>
    fake.session({ userId, roles: ['user'], authTime: rk.kit.clock.now() });
  const audits = (orgId: string) =>
    all(db(), "SELECT id FROM audit_log WHERE org_id = ? AND action = 'org.billing_cap_set'", [
      orgId,
    ]);
  const rowOf = (orgId: string) =>
    first<{ cap_minor: number | null }>(
      db(),
      'SELECT cap_minor FROM billing_overage WHERE org_id = ?',
      [orgId],
    );

  async function member() {
    const m = await rk.org(['org_admin']);
    await run(db(), 'UPDATE org_entitlements SET preset = ?, updated_at = ? WHERE org_id = ?', [
      'starter',
      rk.kit.clock.now(),
      m.orgId,
    ]);
    await run(db(), 'UPDATE billing_accounts SET billable = 1 WHERE org_id = ?', [m.orgId]);
    await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [m.orgId]);
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
       VALUES (?, ?, 1, 'starter', 'month', 'active', 0, 'admin')`,
      [`or-sub-${++seq}`, m.orgId],
    );
    return { ...m, headers: session(m.userId) };
  }

  beforeAll(() => {
    fake.bindSessions(db(), rk.kit.clock);
    fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  });

  it('answers the first read without a row and writes nothing', async () => {
    const m = await member();
    mocks.issued = 5000 + 20_000;
    const res = await call('GET', m.orgId, m.headers);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ effectiveCapMinor: 14_900, paused: true });
    expect(await rowOf(m.orgId)).toBeNull();
    const alerts = await all(db(), 'SELECT 1 FROM billing_overage_alerts WHERE org_id = ?', [
      m.orgId,
    ]);
    expect(alerts).toHaveLength(0);
  });

  it('saves the cap with its figures and audit row, and leaves the pause and alerts to the job', async () => {
    const m = await member();
    mocks.issued = 5000 + 20_000;
    const res = await call('PUT', m.orgId, m.headers, { capMinor: 30_000, alerts: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      capMinor: 30_000,
      effectiveCapMinor: 30_000,
      paused: false,
    });
    expect(
      await first(db(), 'SELECT * FROM billing_overage WHERE org_id = ?', [m.orgId]),
    ).toMatchObject({
      cap_minor: 30_000,
      effective_cap_minor: 30_000,
      extras_minor: 20_000,
      paused: 0,
      computed_at: 0,
    });
    expect(await audits(m.orgId)).toHaveLength(1);
    const alerts = await all(db(), 'SELECT 1 FROM billing_overage_alerts WHERE org_id = ?', [
      m.orgId,
    ]);
    expect(alerts).toHaveLength(0);
  });

  it('refuses another org and a member without billing:write, changing nothing', async () => {
    const a = await member();
    const b = await member();
    const body = { capMinor: 30_000, alerts: false };
    const other = await call('PUT', b.orgId, a.headers, body);
    expect(other.status).toBeGreaterThanOrEqual(400);
    const readOnly = await call(
      'PUT',
      a.orgId,
      fake.apiKey({ orgId: a.orgId, scopes: ['billing:read'] }),
      body,
    );
    expect(readOnly.status).toBe(403);
    for (const id of [a.orgId, b.orgId]) {
      expect(await rowOf(id)).toBeNull();
      expect(await audits(id)).toHaveLength(0);
    }
  });
});
