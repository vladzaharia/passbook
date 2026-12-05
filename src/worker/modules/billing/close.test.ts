import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { periodHours, periodOf } from '../usage/periods.ts';
import {
  billableOrg,
  countOf,
  dueAfter,
  linesOf,
  seedUsage,
  statementsOf,
} from './close-test-fixtures.ts';
import { DEFER_MS } from './repo-period-due.ts';
import { periodRow } from './repo-periods.ts';
import { closeOne } from './service-close.ts';
import { lateAdjustments, rateInputs } from './service-statements.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);
const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);

describe('closing across the clock changes', () => {
  it.each([
    ['America/Los_Angeles', '2026-03', 743],
    ['Europe/London', '2026-03', 743],
    ['Europe/London', '2026-10', 745],
    ['Australia/Sydney', '2026-10', 743],
  ])('%s %s is %i hours with every local day counted', async (zone, month, hours) => {
    const p = periodOf(month, zone);
    expect(periodHours(p)).toBe(hours);
    const orgId = await billableOrg(rk, p.startMs);
    await seedUsage(rk, orgId, zone, month, 2, { emails: 1 });
    rk.kit.clock.set(dueAfter(p));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const [statement] = await statementsOf(rk, orgId);
    const row = await first<{ period_start_ms: number; period_end_ms: number; time_zone: string }>(
      db(),
      'SELECT period_start_ms, period_end_ms, time_zone FROM billing_statements WHERE id = ?',
      [statement?.id ?? ''],
    );
    expect(row).toEqual({ period_start_ms: p.startMs, period_end_ms: p.endMs, time_zone: zone });
    const period = await periodRow(db(), orgId, p.startMs);
    if (!period) throw new Error('period missing');
    const { inputs } = await rateInputs(ctx(), orgId, period);
    const days = (p.month === '2026-03' ? 31 : 31) as number;
    expect(inputs.closing.days).toBe(days);
    expect(inputs.closing.usage.emails).toBe(days);
    expect(statement?.rating_input_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('an annual org', () => {
  it('closed 13 times gets exactly one plan line', async () => {
    const zone = 'America/Los_Angeles';
    const first_ = periodOf('2026-01', zone);
    const orgId = await billableOrg(rk, first_.startMs, 'year', 'standard');
    const periods = await seedUsage(rk, orgId, zone, '2026-01', 14);
    for (const p of periods.slice(0, 13)) {
      rk.kit.clock.set(dueAfter(p));
      expect(await closeOne(ctx(), orgId)).toBe('closed');
    }
    const statements = await statementsOf(rk, orgId);
    expect(statements).toHaveLength(13);
    const plans = (await Promise.all(statements.map((s) => linesOf(rk, s.id))))
      .flat()
      .filter((l) => l.kind === 'plan');
    expect(plans).toHaveLength(1);
  });
});

describe('the close is safe to repeat', () => {
  async function fresh() {
    const zone = 'America/Los_Angeles';
    const p = periodOf('2026-05', zone);
    const orgId = await billableOrg(rk, p.startMs);
    const periods = await seedUsage(rk, orgId, zone, '2026-05', 3, { emails: 2 });
    rk.kit.clock.set(dueAfter(p));
    return { orgId, periods, p };
  }

  it('a redelivered job writes nothing new', async () => {
    const { orgId } = await fresh();
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const before = await all(
      db(),
      'SELECT * FROM billing_statement_lines WHERE org_id = ? ORDER BY id',
      [orgId],
    );
    expect(await closeOne(ctx(), orgId)).toBe('early');
    expect(await statementsOf(rk, orgId)).toHaveLength(1);
    expect(
      await all(db(), 'SELECT * FROM billing_statement_lines WHERE org_id = ? ORDER BY id', [
        orgId,
      ]),
    ).toEqual(before);
  });

  it('two concurrent jobs give one statement', async () => {
    const { orgId } = await fresh();
    await Promise.all([closeOne(ctx(), orgId), closeOne(ctx(), orgId)]);
    expect(await statementsOf(rk, orgId)).toHaveLength(1);
    expect(
      await countOf(
        rk,
        "SELECT COUNT(*) AS n FROM billing_periods WHERE org_id = ? AND status = 'closed'",
        [orgId],
      ),
    ).toBe(1);
  });

  it('a crash between rating and the batch, then a retry, gives the same hash and lines', async () => {
    const { orgId, p } = await fresh();
    const period = await seedAndRead(orgId, p.startMs);
    const expected = (await rateInputs(ctx(), orgId, period)).hash;
    const spy = vi.spyOn(db(), 'batch').mockRejectedValueOnce(new Error('crash'));
    await expect(closeOne(ctx(), orgId)).rejects.toThrow('crash');
    spy.mockRestore();
    expect(await statementsOf(rk, orgId)).toHaveLength(0);
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const [statement] = await statementsOf(rk, orgId);
    expect(statement?.rating_input_hash).toBe(expected);
    const lines = await linesOf(rk, statement?.id ?? '');
    expect(lines.length).toBeGreaterThan(0);
  });

  async function seedAndRead(orgId: string, startMs: number) {
    const row = await first<{ n: number }>(
      db(),
      'SELECT COUNT(*) AS n FROM billing_periods WHERE org_id = ?',
      [orgId],
    );
    if (!row?.n) await closeSeedOnly(orgId);
    const period = await periodRow(db(), orgId, startMs);
    if (!period) throw new Error('period missing');
    return period;
  }

  async function closeSeedOnly(orgId: string) {
    const { seedPeriod } = await import('./repo-periods.ts');
    const u = await first<{ start_ms: number; end_ms: number; month: string; time_zone: string }>(
      db(),
      'SELECT start_ms, end_ms, month, time_zone FROM usage_periods WHERE org_id = ? ORDER BY start_ms LIMIT 1',
      [orgId],
    );
    if (!u) throw new Error('usage missing');
    await seedPeriod(ctx(), orgId, {
      startMs: u.start_ms,
      endMs: u.end_ms,
      month: u.month,
      timeZone: u.time_zone,
      dueAt: u.end_ms + 1,
      now: rk.kit.clock.now(),
    });
  }

  it('unsettled usage defers the close', async () => {
    const { orgId, p } = await fresh();
    const lastDay = await first<{ local_day: string }>(
      db(),
      'SELECT local_day FROM usage_day_bounds WHERE org_id = ? AND start_ms < ? ORDER BY start_ms DESC LIMIT 1',
      [orgId, p.endMs],
    );
    await run(db(), 'UPDATE usage_gauge_daily SET final = 0 WHERE org_id = ? AND local_day = ?', [
      orgId,
      lastDay?.local_day ?? '',
    ]);
    expect(await closeOne(ctx(), orgId)).toBe('deferred');
    const period = await periodRow(db(), orgId, p.startMs);
    expect(period).toMatchObject({ status: 'open', attempts: 1, last_code: 'USAGE_NOT_SETTLED' });
    expect(period?.due_at).toBe(rk.kit.clock.now() + DEFER_MS);
    expect(await statementsOf(rk, orgId)).toHaveLength(0);
    await run(db(), 'UPDATE usage_gauge_daily SET final = 1 WHERE org_id = ?', [orgId]);
    rk.kit.clock.set(rk.kit.clock.now() + DEFER_MS);
    expect(await closeOne(ctx(), orgId)).toBe('closed');
  });

  it('a suspended org still closes', async () => {
    const { orgId } = await fresh();
    await run(db(), "UPDATE orgs SET status = 'suspended' WHERE id = ?", [orgId]);
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    expect(await statementsOf(rk, orgId)).toHaveLength(1);
  });
});

describe('late usage', () => {
  it('becomes one idempotent set of adjustments on the next statement', async () => {
    const zone = 'America/Los_Angeles';
    const p1 = periodOf('2026-06', zone);
    const orgId = await billableOrg(rk, p1.startMs);
    const [, p2] = await seedUsage(rk, orgId, zone, '2026-06', 3);
    rk.kit.clock.set(dueAfter(p1));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const [first1] = await statementsOf(rk, orgId);
    await run(db(), "UPDATE billing_statements SET status = 'approved' WHERE id = ?", [
      first1?.id ?? '',
    ]);
    await run(
      db(),
      "INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, 'emails', '2026-06-10', 500000)",
      [orgId],
    );
    rk.kit.clock.set(dueAfter(p2 ?? p1));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const statements = await statementsOf(rk, orgId);
    const lines = await linesOf(rk, statements[1]?.id ?? '');
    const adjustments = lines.filter((l) => l.kind === 'adjustment');
    expect(adjustments.length).toBeGreaterThan(0);
    expect(adjustments.every((l) => l.source_id === first1?.id)).toBe(true);
    expect(adjustments.reduce((n, l) => n + l.amount_minor, 0)).toBeGreaterThan(0);
    const prev = await periodRow(db(), orgId, p1.startMs);
    if (!prev) throw new Error('period missing');
    expect(await lateAdjustments(ctx(), orgId, prev)).toEqual([]);
  });
});

describe('auto-up', () => {
  it('writes the subscription change and the auto_up line in the close batch', async () => {
    const zone = 'America/Los_Angeles';
    const p1 = periodOf('2026-08', zone);
    const orgId = await billableOrg(rk, p1.startMs);
    await seedUsage(rk, orgId, zone, '2026-08', 2, { emails: 100000, issued: 100000 });
    rk.kit.clock.set(dueAfter(p1));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const subs = await all<{
      plan_id: string;
      status: string;
      change_kind: string;
      starts_at: number;
      ends_at: number | null;
    }>(
      db(),
      'SELECT plan_id, status, change_kind, starts_at, ends_at FROM billing_subscriptions WHERE org_id = ? ORDER BY starts_at',
      [orgId],
    );
    expect(subs).toHaveLength(2);
    expect(subs[0]).toMatchObject({ status: 'ended', ends_at: p1.endMs });
    expect(subs[1]).toMatchObject({
      status: 'active',
      change_kind: 'auto_up',
      starts_at: p1.endMs,
    });
    const [statement] = await statementsOf(rk, orgId);
    const lines = await linesOf(rk, statement?.id ?? '');
    expect(lines.some((l) => l.kind === 'auto_up')).toBe(true);
  });
});

describe('what the close job will not seed or retry', () => {
  const zone = 'America/Los_Angeles';

  it('seeds no period for an org without a live subscription or without billing (S1 L2)', async () => {
    const p = periodOf('2026-06', zone);
    const ended = await billableOrg(rk, p.startMs);
    await seedUsage(rk, ended, zone, '2026-06', 2);
    await run(db(), "UPDATE billing_subscriptions SET status = 'ended' WHERE org_id = ?", [ended]);
    const unbilled = await billableOrg(rk, p.startMs);
    await seedUsage(rk, unbilled, zone, '2026-06', 2);
    await run(db(), 'UPDATE billing_accounts SET billable = 0 WHERE org_id = ?', [unbilled]);
    rk.kit.clock.set(dueAfter(p));
    for (const orgId of [ended, unbilled]) {
      expect(await closeOne(ctx(), orgId)).toBe('skipped');
      expect(
        await countOf(rk, 'SELECT COUNT(*) AS n FROM billing_periods WHERE org_id = ?', [orgId]),
      ).toBe(0);
    }
  });

  it('parks a period whose month a final already holds, with a stable code and no retry (S1 M3)', async () => {
    const p = periodOf('2026-07', zone);
    const orgId = await billableOrg(rk, p.startMs);
    await seedUsage(rk, orgId, zone, '2026-07', 2);
    await run(
      db(),
      `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, replaces_id, status, period_start_ms,
         period_end_ms, time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash,
         rater_version, evidence_json, rated_at, created_at)
       VALUES (?, ?, 'final', '2026-07', 0, NULL, 'rated', 0, 1, 'UTC', 1, 0, 0, 0, ?, 1, '{}', 0, 0)`,
      [`taken-${orgId}`, orgId, 'e'.repeat(64)],
    );
    rk.kit.clock.set(dueAfter(p));
    await expect(closeOne(ctx(), orgId)).resolves.toBe('blocked');
    const parked = await periodRow(db(), orgId, p.startMs);
    expect(parked).toMatchObject({ status: 'open', last_code: 'BILLING_PERIOD_STATEMENT_TAKEN' });
    expect(parked?.due_at).toBeGreaterThan(rk.kit.clock.now() + DEFER_MS);
    expect(await closeOne(ctx(), orgId)).toBe('early');
  });

  it('defers a period the AutoUp compare-and-set lost, and does not call it closed (S1 L3)', async () => {
    const p = periodOf('2026-08', zone);
    const orgId = await billableOrg(rk, p.startMs, 'month', 'starter');
    await seedUsage(rk, orgId, zone, '2026-08', 3, { emails: 40_000_000 });
    rk.kit.clock.set(p.startMs + 1);
    expect(await closeOne(ctx(), orgId)).toBe('early');
    rk.kit.clock.set(dueAfter(p));
    // The subscription AutoUp would move changes under the batch: its compare-and-set loses, the period stays open.
    const spy = vi.spyOn(db(), 'batch').mockImplementationOnce(async () => {
      await run(db(), "UPDATE billing_subscriptions SET plan_id = 'business' WHERE org_id = ?", [
        orgId,
      ]);
      throw new ConflictError('The statement changed.', 'STATEMENT_CONFLICT');
    });
    const outcome = await closeOne(ctx(), orgId);
    spy.mockRestore();
    expect(outcome).toBe('deferred');
    expect(await periodRow(db(), orgId, p.startMs)).toMatchObject({
      status: 'open',
      last_code: 'CLOSE_RACED',
    });
  });
});
