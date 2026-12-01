import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { computeOverage, overageTick, PRE_PAUSE_HOOKS } from './overage.ts';
import { ALERT_SUPPRESSORS } from './overage-alerts.ts';
import { rateCurrentMonth } from './overage-rate.ts';
import { writeSettings } from './repo-overage.ts';

const DAY = 86_400_000;
const mocks = vi.hoisted(() => ({
  month: { startMs: 0, endMs: 0 },
  issued: 0,
  sent: [] as { to: string; subject: string; html: string }[],
}));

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
  createEmailBindingMailer: () => ({
    send: async (m: { to: string; subject: string; html: string }) => {
      mocks.sent.push(m);
      return { messageId: 'm' };
    },
  }),
}));

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);
const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
let seq = 0;

beforeEach(() => {
  // The entitlement view expires grants against the wall clock, so the period sits around it.
  const wall = Date.now();
  mocks.month = { startMs: wall - 10 * DAY, endMs: wall + 20 * DAY };
  mocks.issued = 0;
  mocks.sent.length = 0;
  PRE_PAUSE_HOOKS.length = 0;
  ALERT_SUPPRESSORS.length = 0;
});

const authorities = new Map<string, Awaited<ReturnType<RetentionKit['org']>>['authority']>();

const setCap = (orgId: string, input: { capMinor: number | null; alerts: boolean }) => {
  const authority = authorities.get(orgId);
  if (!authority) throw new Error('Org fixture missing');
  return writeSettings(ctx(), authority, input, null, rk.kit.clock.now(), {
    actorType: 'system',
    orgId,
    action: 'org.billing_cap_set',
  });
};

async function orgOn(preset: string) {
  const { orgId, authority } = await rk.org(['org_admin']);
  authorities.set(orgId, authority);
  await run(db(), 'UPDATE org_entitlements SET preset = ?, updated_at = ? WHERE org_id = ?', [
    preset,
    rk.kit.clock.now(),
    orgId,
  ]);
  await run(db(), 'UPDATE billing_accounts SET billable = 1 WHERE org_id = ?', [orgId]);
  await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [orgId]);
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
     VALUES (?, ?, 1, ?, 'month', 'active', 0, 'admin')`,
    [`ov-sub-${++seq}`, orgId, preset],
  );
  return orgId;
}

/** Admit One includes 5,000 passes and bills each 100 over at $1: this many issued make `minor` of extras. */
const issuedFor = (minor: number) => 5000 + minor;

const paused = async (orgId: string) =>
  (
    await first<{ value: string }>(
      db(),
      "SELECT value FROM org_entitlement_values WHERE org_id = ? AND key = 'passes.issuePaused'",
      [orgId],
    )
  )?.value === '1';

describe('overage figures', () => {
  it('$140 of extras on Admit One pays $179 and is not paused', async () => {
    const orgId = await orgOn('starter');
    mocks.issued = issuedFor(14_000);
    const row = await computeOverage(ctx(), orgId);
    expect(row).toMatchObject({ extras_minor: 14_000, effective_cap_minor: 14_900, paused: 0 });
    expect((await rateCurrentMonth(ctx(), orgId))?.result.total).toBe(17_900);
    expect(await paused(orgId)).toBe(false);
  });

  it('the default cap pauses new passes and extras past it are not billed', async () => {
    const orgId = await orgOn('starter');
    mocks.issued = issuedFor(14_900);
    expect(await computeOverage(ctx(), orgId)).toMatchObject({ paused: 1, extras_minor: 14_900 });
    expect(await paused(orgId)).toBe(true);
    mocks.issued = issuedFor(20_000);
    expect(await computeOverage(ctx(), orgId)).toMatchObject({ paused: 1, extras_minor: 14_900 });
    expect((await rateCurrentMonth(ctx(), orgId))?.result.total).toBe(3900 + 14_900);
  });

  it('a raised cap lifts the pause', async () => {
    const orgId = await orgOn('starter');
    mocks.issued = issuedFor(14_900);
    await computeOverage(ctx(), orgId);
    await setCap(orgId, { capMinor: 30_000, alerts: true });
    expect(await computeOverage(ctx(), orgId)).toMatchObject({
      paused: 0,
      effective_cap_minor: 30_000,
    });
    expect(await paused(orgId)).toBe(false);
  });

  it('the new month lifts the pause', async () => {
    const orgId = await orgOn('starter');
    mocks.issued = issuedFor(14_900);
    await computeOverage(ctx(), orgId);
    rk.kit.clock.advance(31 * DAY);
    mocks.month = { startMs: mocks.month.endMs, endMs: mocks.month.endMs + 30 * DAY };
    mocks.issued = 0;
    expect(await computeOverage(ctx(), orgId)).toMatchObject({ paused: 0, extras_minor: 0 });
    expect(await paused(orgId)).toBe(false);
  });

  it('after an AutoUp move the new plan rates the whole month', async () => {
    const orgId = await orgOn('standard');
    mocks.issued = issuedFor(14_000);
    const month = await rateCurrentMonth(ctx(), orgId);
    expect(month?.result.evidence.plan).toBe('standard');
    expect(month?.result.lines.some((l) => l.kind === 'auto_up')).toBe(false);
    expect(month?.result.evidence.extrasMinor).toBeLessThan(14_000);
  });

  it('a pre-pause hook runs at the cap, before the pause is written', async () => {
    const orgId = await orgOn('starter');
    const seen: number[] = [];
    PRE_PAUSE_HOOKS.push(async (_c, input) => {
      seen.push(input.capMinor);
      expect(await paused(orgId)).toBe(false);
      return false;
    });
    mocks.issued = issuedFor(14_000);
    await computeOverage(ctx(), orgId);
    expect(seen).toEqual([]);
    mocks.issued = issuedFor(14_900);
    await computeOverage(ctx(), orgId);
    expect(seen).toEqual([14_900]);
    expect(await paused(orgId)).toBe(true);
  });

  it('an org without a subscription has nothing to rate and backs off', async () => {
    const { orgId } = await rk.org(['org_admin']);
    await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [orgId]);
    expect(await computeOverage(ctx(), orgId)).toBeNull();
    const row = await first<{ computed_at: number }>(
      db(),
      'SELECT computed_at FROM billing_overage WHERE org_id = ?',
      [orgId],
    );
    expect(row?.computed_at).toBe(rk.kit.clock.now());
  });

  it('the hourly tick recomputes only orgs whose figures are an hour old', async () => {
    const orgId = await orgOn('starter');
    // Other orgs of the shared database would fill the slice ahead of this one.
    await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id != ?', [orgId]);
    mocks.issued = issuedFor(1000);
    await overageTick(ctx());
    const read = () =>
      first<{ extras_minor: number }>(
        db(),
        'SELECT extras_minor FROM billing_overage WHERE org_id = ?',
        [orgId],
      );
    expect((await read())?.extras_minor).toBe(1000);
    mocks.issued = issuedFor(2000);
    rk.kit.clock.advance(30 * 60_000);
    await overageTick(ctx());
    expect((await read())?.extras_minor).toBe(1000);
    rk.kit.clock.advance(31 * 60_000);
    await overageTick(ctx());
    expect((await read())?.extras_minor).toBe(2000);
  });
});

describe('overage alerts', () => {
  it('each threshold is sent once per period, with the plan icon', async () => {
    const orgId = await orgOn('starter');
    mocks.issued = issuedFor(8000);
    await computeOverage(ctx(), orgId);
    expect(mocks.sent).toHaveLength(1);
    expect(mocks.sent[0]?.subject).toContain('50%');
    expect(mocks.sent[0]?.html).toContain('/email/plans/starter-2x.png');
    await computeOverage(ctx(), orgId);
    expect(mocks.sent).toHaveLength(1);
    mocks.issued = issuedFor(12_000);
    await computeOverage(ctx(), orgId);
    mocks.issued = issuedFor(14_900);
    await computeOverage(ctx(), orgId);
    await computeOverage(ctx(), orgId);
    expect(mocks.sent.map((m) => m.subject.match(/\d+%|reached/)?.[0])).toEqual([
      '50%',
      '80%',
      'reached',
    ]);
  });

  it('the next period sends again', async () => {
    const orgId = await orgOn('starter');
    mocks.issued = issuedFor(8000);
    await computeOverage(ctx(), orgId);
    rk.kit.clock.advance(31 * DAY);
    mocks.month = { startMs: mocks.month.endMs, endMs: mocks.month.endMs + 30 * DAY };
    await computeOverage(ctx(), orgId);
    expect(mocks.sent).toHaveLength(2);
  });

  it('alerts off and a suppressor send nothing, and the claim still holds', async () => {
    const off = await orgOn('starter');
    await setCap(off, { capMinor: null, alerts: false });
    mocks.issued = issuedFor(8000);
    await computeOverage(ctx(), off);
    const held = await orgOn('starter');
    ALERT_SUPPRESSORS.push(async () => true);
    await computeOverage(ctx(), held);
    ALERT_SUPPRESSORS.length = 0;
    await computeOverage(ctx(), held);
    expect(mocks.sent).toHaveLength(0);
  });
});
