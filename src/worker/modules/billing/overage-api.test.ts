import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { PRE_PAUSE_HOOKS } from './overage.ts';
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
      alertLevel: 100,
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
