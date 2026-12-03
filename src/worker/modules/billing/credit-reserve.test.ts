import { beforeAll, describe, expect, it, vi } from 'vitest';
import { rateFinal } from '../../../shared/billing/rate/rate-month.ts';
import { jobGrant } from '../../platform/authority.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { periodOf } from '../usage/periods.ts';
import { billableOrg, dueAfter, linesOf, seedUsage, statementsOf } from './close-test-fixtures.ts';
import { loadChangeContext } from './plan-change-input.ts';
import { DEFER_MS } from './repo-period-due.ts';
import { periodRow } from './repo-periods.ts';
import { creditsHeldBy } from './repo-statement-input.ts';
import { insertStatement } from './repo-statement-write.ts';
import { closeOne } from './service-close.ts';
import { lateAdjustments, rateInputs, rerate } from './service-statements.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);
const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
const ZONE = 'America/Los_Angeles';
let seq = 0;

async function addCredit(orgId: string, amount: number): Promise<string> {
  const id = `cr-${orgId}-${++seq}`;
  await run(
    db(),
    `INSERT INTO billing_credits (id, org_id, amount_minor, remaining_minor, reason, note, idempotency_key, created_by_kind, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'goodwill', 'n', ?, 'user', 'u', 0, 0)`,
    [id, orgId, amount, amount, `k-${id}`],
  );
  return id;
}

const remaining = async (id: string): Promise<number> =>
  (
    await first<{ n: number }>(
      db(),
      'SELECT remaining_minor AS n FROM billing_credits WHERE id = ?',
      [id],
    )
  )?.n ?? -1;

/** An org with three seeded months from `month`, and what each of the first two would total with no credit. */
async function fresh(month: string, perDay: { emails?: number } = {}) {
  const p1 = periodOf(month, ZONE);
  const orgId = await billableOrg(rk, p1.startMs);
  const periods = await seedUsage(rk, orgId, ZONE, month, 3, perDay);
  const totals: number[] = [];
  for (const p of periods.slice(0, 2)) {
    const r = await rateInputs(ctx(), orgId, {
      start_ms: p.startMs,
      end_ms: p.endMs,
      month: p.month,
      time_zone: ZONE,
    });
    totals.push(r.result.total);
  }
  return { orgId, periods, totals: totals as [number, number] };
}

/** Runs `change` once, just before the first batch that carries a statement matching `sql`: the read-to-write gap of a race. */
function beforeBatch(sql: RegExp, change: () => Promise<unknown>): () => void {
  const prepare = db().prepare.bind(db());
  const batch = db().batch.bind(db());
  const marked = new WeakSet<D1PreparedStatement>();
  let fired = false;
  const prepared = vi.spyOn(db(), 'prepare').mockImplementation((text) => {
    const statement = prepare(text);
    if (!sql.test(text)) return statement;
    return new Proxy(statement, {
      get(target, key) {
        if (key === 'bind')
          return (...values: unknown[]) => {
            const bound = target.bind(...values);
            marked.add(bound);
            return bound;
          };
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  });
  const batched = vi.spyOn(db(), 'batch').mockImplementation(async (statements) => {
    if (!fired && statements.some((x) => marked.has(x))) {
      fired = true;
      await change();
    }
    return batch(statements);
  });
  return () => {
    prepared.mockRestore();
    batched.mockRestore();
  };
}

const creditLines = async (statementId: string) =>
  (await linesOf(rk, statementId)).filter((l) => l.kind === 'credit');

describe('credits are reserved when a statement is rated (M1)', () => {
  it('spends a credit across M and M+1 once', async () => {
    const { orgId, periods, totals } = await fresh('2026-06');
    const [t1, t2] = totals;
    expect(t1).toBeGreaterThan(0);
    const credit = await addCredit(orgId, t1 + Math.floor(t2 / 2));
    for (const p of periods.slice(0, 2)) {
      rk.kit.clock.set(dueAfter(p));
      expect(await closeOne(ctx(), orgId)).toBe('closed');
    }
    const [m1, m2] = await statementsOf(rk, orgId);
    expect((await creditLines(m1?.id ?? '')).reduce((n, l) => n + l.amount_minor, 0)).toBe(-t1);
    expect((await creditLines(m2?.id ?? '')).reduce((n, l) => n + l.amount_minor, 0)).toBe(
      -Math.floor(t2 / 2),
    );
    expect(await remaining(credit)).toBe(0);
  });

  it('leaves what a statement did not need', async () => {
    const { orgId, periods, totals } = await fresh('2026-07');
    const credit = await addCredit(orgId, totals[0] * 3);
    rk.kit.clock.set(dueAfter(periods[0] as (typeof periods)[0]));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    expect(await remaining(credit)).toBe(totals[0] * 2);
  });

  it('aborts the close that lost the credit to a concurrent write, and the retry reads again', async () => {
    const { orgId, periods, totals } = await fresh('2026-08');
    const credit = await addCredit(orgId, totals[0] * 2);
    rk.kit.clock.set(dueAfter(periods[0] as (typeof periods)[0]));
    const take = totals[0];
    // Another writer spends the credit between the close's read and its batch.
    const restore = beforeBatch(/UPDATE billing_credits/, () =>
      run(db(), 'UPDATE billing_credits SET remaining_minor = remaining_minor - ? WHERE id = ?', [
        take * 2 - take / 2,
        credit,
      ]),
    );
    // The period stays open, so the close parks it for a short retry (fix B) instead of reporting a lost race.
    expect(await closeOne(ctx(), orgId)).toBe('deferred');
    restore();
    expect(await statementsOf(rk, orgId)).toHaveLength(0);
    expect(await remaining(credit)).toBe(take / 2);
    rk.kit.clock.set(rk.kit.clock.now() + DEFER_MS + 1);
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const [m1] = await statementsOf(rk, orgId);
    expect((await creditLines(m1?.id ?? '')).reduce((n, l) => n + l.amount_minor, 0)).toBe(
      -take / 2,
    );
    expect(await remaining(credit)).toBe(0);
  });

  it('never spends more than the credit when two ratings read it together', async () => {
    const { orgId, periods, totals } = await fresh('2026-09');
    const credit = await addCredit(orgId, totals[0]);
    const [p1, p2] = periods;
    const asRow = (p: NonNullable<typeof p1>) => ({
      start_ms: p.startMs,
      end_ms: p.endMs,
      month: p.month,
      time_zone: ZONE,
    });
    // Both statements are rated against the full credit; only one may keep it.
    const a = await rateInputs(ctx(), orgId, asRow(p1 as NonNullable<typeof p1>));
    const b = await rateInputs(ctx(), orgId, asRow(p2 as NonNullable<typeof p2>));
    expect(a.inputs.creditRemaining.get(credit)).toBe(totals[0]);
    expect(b.inputs.creditRemaining.get(credit)).toBe(totals[0]);
    rk.kit.clock.set(dueAfter(p1 as NonNullable<typeof p1>));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const g = jobGrant(ctx(), {
      purpose: BILLING_PERIOD_JOB_PURPOSE,
      job: 'billing-period',
      orgId,
      tables: [
        'billing_statements',
        'billing_statement_lines',
        'billing_credits',
        'billing_credit_applications',
      ],
      inactiveOk: true,
      codes: { lineage: 'STATEMENT_CONFLICT' },
    });
    insertStatement(
      g,
      {
        id: 'late-b',
        kind: 'period',
        periodKey: (p2 as NonNullable<typeof p2>).month,
        reissue: 0,
        replacesId: null,
        periodStartMs: (p2 as NonNullable<typeof p2>).startMs,
        periodEndMs: (p2 as NonNullable<typeof p2>).endMs,
        timeZone: ZONE,
        zoneFallback: false,
        catalogVersion: b.inputs.catalogVersion,
        result: b.result,
        ratingInputHash: b.hash,
        raterVersion: 1,
        covers: b.covers,
        now: rk.kit.clock.now(),
      },
      () => `late-b-line-${++seq}`,
    );
    await expect(g.commit()).rejects.toMatchObject({ code: 'STATEMENT_CONFLICT' });
    expect(await remaining(credit)).toBe(0);
    expect(await first(db(), "SELECT 1 FROM billing_statements WHERE id = 'late-b'")).toBeNull();
    for (const table of [
      'billing_statement_lines',
      'billing_credit_applications',
      'billing_statement_actions',
    ])
      expect(
        await first(db(), `SELECT 1 FROM ${table} WHERE statement_id = 'late-b'`),
        table,
      ).toBeNull();
  });

  it('a final statement spends no credit, so a final and a period never double-spend', async () => {
    const { orgId, periods, totals } = await fresh('2026-10');
    const credit = await addCredit(orgId, totals[0] * 2);
    rk.kit.clock.set(dueAfter(periods[0] as (typeof periods)[0]));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const left = await remaining(credit);
    expect(left).toBe(totals[0]);
    const c = await loadChangeContext(ctx(), orgId);
    expect(c.input.credits ?? []).toEqual([]);
    expect(rateFinal(c.input).lines.some((l) => l.kind === 'credit')).toBe(false);
    expect(await remaining(credit)).toBe(left);
  });
});

describe('a re-rate gives credit back and takes it anew', () => {
  async function ratedWithUsage(month: string, emails = 40000) {
    const f = await fresh(month, { emails });
    const credit = await addCredit(f.orgId, 10_000_000);
    rk.kit.clock.set(dueAfter(f.periods[0] as (typeof f.periods)[0]));
    expect(await closeOne(ctx(), f.orgId)).toBe('closed');
    const [s] = await statementsOf(rk, f.orgId);
    return { ...f, credit, statementId: s?.id ?? '' };
  }

  it('frees credit when the total goes down', async () => {
    const { orgId, credit, statementId } = await ratedWithUsage('2026-11');
    const before = await remaining(credit);
    const held = await creditsHeldBy(db(), orgId, statementId);
    expect(held.get(credit)).toBe(10_000_000 - before);
    await run(db(), "DELETE FROM usage_daily WHERE org_id = ? AND meter = 'emails'", [orgId]);
    const out = await rerate(ctx(), { orgId, statementId, revision: 0 });
    expect(out.changed).toBe(true);
    const after = await remaining(credit);
    expect(after).toBeGreaterThan(before);
    const spent = (await creditLines(statementId)).reduce((n, l) => n - l.amount_minor, 0);
    expect(10_000_000 - after).toBe(spent);
    expect((await creditsHeldBy(db(), orgId, statementId)).get(credit)).toBe(spent);
  });

  it('takes more credit when the total goes up, and writes nothing when it is unchanged', async () => {
    const { orgId, credit, statementId } = await ratedWithUsage('2026-12', 0);
    expect(await rerate(ctx(), { orgId, statementId, revision: 0 })).toEqual({
      revision: 0,
      changed: false,
    });
    const before = await remaining(credit);
    await run(
      db(),
      "INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, 'emails', '2026-12-10', 40000)",
      [orgId],
    );
    expect((await rerate(ctx(), { orgId, statementId, revision: 0 })).changed).toBe(true);
    expect(await remaining(credit)).toBeLessThan(before);
  });

  it('aborts a re-rate that lost the credit to a concurrent write', async () => {
    const { orgId, credit, statementId } = await ratedWithUsage('2027-01');
    await run(db(), "DELETE FROM usage_daily WHERE org_id = ? AND meter = 'emails'", [orgId]);
    const restore = beforeBatch(/UPDATE billing_credits/, () =>
      run(db(), 'UPDATE billing_credits SET remaining_minor = remaining_minor - 1 WHERE id = ?', [
        credit,
      ]),
    );
    await expect(rerate(ctx(), { orgId, statementId, revision: 0 })).rejects.toMatchObject({
      code: 'STATEMENT_CONFLICT',
    });
    restore();
    const [s] = await statementsOf(rk, orgId);
    expect(s?.revision).toBe(0);
  });
});

describe('late usage that races an approval is not lost (L4)', () => {
  it('falls through to adjustments when the statement is approved under the re-rate, and logs the race', async () => {
    const f = await fresh('2027-02');
    const [p1] = f.periods;
    rk.kit.clock.set(dueAfter(p1 as NonNullable<typeof p1>));
    expect(await closeOne(ctx(), f.orgId)).toBe('closed');
    const [s] = await statementsOf(rk, f.orgId);
    await run(
      db(),
      "INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, 'emails', '2027-02-10', 500000)",
      [f.orgId],
    );
    const restore = beforeBatch(/UPDATE billing_statements SET/, () =>
      run(db(), "UPDATE billing_statements SET status = 'approved' WHERE id = ?", [s?.id ?? '']),
    );
    const prev = await periodRow(db(), f.orgId, (p1 as NonNullable<typeof p1>).startMs);
    if (!prev) throw new Error('period missing');
    const c = ctx();
    const logged = vi.spyOn(c.log, 'warn');
    const adjustments = await lateAdjustments(c, f.orgId, prev);
    restore();
    expect(adjustments.length).toBeGreaterThan(0);
    expect(adjustments.reduce((n, a) => n + a.amountMinor, 0)).toBeGreaterThan(0);
    expect(logged).toHaveBeenCalledWith(
      'billing.rerate_raced',
      expect.objectContaining({ code: 'STATEMENT_CONFLICT' }),
    );
  });
});
