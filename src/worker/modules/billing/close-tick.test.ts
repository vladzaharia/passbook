import { beforeAll, describe, expect, it } from 'vitest';
import { countQueries } from '../../jobs/query-counter.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { periodOf } from '../usage/periods.ts';
import { billableOrg, dueAfter, seedUsage } from './close-test-fixtures.ts';
import { billingTick } from './jobs-close.ts';
import { tickOrgs } from './repo-period-due.ts';
import { closeOne } from './service-close.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const sent = () =>
  rk.kit.queue.sent
    .filter((m) => (m as { kind?: string }).kind === 'billing.close')
    .map((m) => (m as { orgId: string }).orgId);

describe('the tick', () => {
  it('lists an unseeded org and a due period in one query, and not an org that is not due', async () => {
    const zone = 'Europe/London';
    const p = periodOf('2026-02', zone);
    const unseeded = await billableOrg(rk, p.startMs);
    await seedUsage(rk, unseeded, zone, '2026-02', 2);
    const due = await billableOrg(rk, p.startMs);
    await seedUsage(rk, due, zone, '2026-02', 2);
    const ctx = jobCtxOf(rk.kit);
    rk.kit.clock.set(dueAfter(p));
    await closeOne(ctx, due);
    // `due` closed February and opened March, which is not due yet; `unseeded` has no period at all.
    const counter = countQueries(rk.kit.env);
    const listed = await tickOrgs(counter.env.DB, rk.kit.clock.now());
    expect(counter.count()).toBe(1);
    expect(listed).toContain(unseeded);
    expect(listed).not.toContain(due);
    rk.kit.clock.set(dueAfter(periodOf('2026-03', zone)));
    expect(await tickOrgs(rk.kit.env.DB, rk.kit.clock.now())).toContain(due);
  });

  it('sends one close job per listed org', async () => {
    const zone = 'Europe/London';
    const p = periodOf('2026-04', zone);
    const orgId = await billableOrg(rk, p.startMs);
    await seedUsage(rk, orgId, zone, '2026-04', 2);
    rk.kit.clock.set(dueAfter(p));
    await billingTick(jobCtxOf(rk.kit));
    expect(sent()).toContain(orgId);
  });

  it('lists a due close before the orgs that only need a period seeded (S1 L6)', async () => {
    const zone = 'Europe/London';
    const june = periodOf('2026-06', zone);
    const due = await billableOrg(rk, june.startMs);
    await seedUsage(rk, due, zone, '2026-06', 2);
    const seeds = [await billableOrg(rk, june.startMs), await billableOrg(rk, june.startMs)];
    for (const orgId of seeds) await seedUsage(rk, orgId, zone, '2026-06', 2);
    rk.kit.clock.set(dueAfter(june));
    await closeOne(jobCtxOf(rk.kit), due);
    rk.kit.clock.set(dueAfter(periodOf('2026-07', zone)));
    const listed = await tickOrgs(rk.kit.env.DB, rk.kit.clock.now(), 500);
    for (const orgId of seeds) expect(listed).toContain(orgId);
    for (const orgId of seeds) expect(listed.indexOf(due)).toBeLessThan(listed.indexOf(orgId));
  });
});
