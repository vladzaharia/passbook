import { beforeAll, describe, expect, it } from 'vitest';
import { RATER_VERSION, rateStatement } from '../../../shared/billing/rate/rate-statement.ts';
import { CATALOG_V1 as catalog } from '../../../shared/catalog/v1.ts';
import { jobGrant } from '../../platform/authority.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { addPeriod, closePeriod, deferPeriod, duePeriods, periodRow } from './repo-periods.ts';
import { insertStatement, type NewStatement, rerateStatement } from './repo-statement-write.ts';
import { statementWithLines } from './repo-statements.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
let seq = 0;
const newId = () => `bsl-${++seq}`;
const START = Date.UTC(2026, 10, 1);
const END = Date.UTC(2026, 11, 1);
const NEXT_END = Date.UTC(2027, 0, 1);

const usage = (live: number) => ({ live_passes: live, passes_issued: 0, emails: 0 });
const rated = (live: number) =>
  rateStatement(
    { catalog, plan: 'starter', interval: 'month', days: 30, usage: usage(live) },
    { catalog, plan: 'starter', interval: 'month', days: 31, usage: usage(0) },
  );

const covers = { arrears: [START, END], advance: [END, NEXT_END] } as const;

function statement(id: string, live: number): NewStatement {
  const result = rated(live);
  return {
    id,
    kind: 'period',
    periodKey: '2026-11',
    reissue: 0,
    replacesId: null,
    periodStartMs: START,
    periodEndMs: END,
    timeZone: 'America/Los_Angeles',
    zoneFallback: false,
    catalogVersion: 1,
    result,
    ratingInputHash: 'a'.repeat(64),
    raterVersion: RATER_VERSION,
    covers,
    now: rk.kit.clock.now(),
  };
}

const grantOf = (orgId: string, tables: string[]) =>
  jobGrant(ctx(), {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId,
    tables,
    inactiveOk: true,
  });

async function orgWithStatement(live = 3000) {
  const { orgId } = await rk.org(['org_admin']);
  const s = statement(`bst-${++seq}`, live);
  const g = grantOf(orgId, ['billing_statements', 'billing_statement_lines']);
  insertStatement(g, s, newId);
  await g.commit();
  return { orgId, s };
}

const rerate = async (orgId: string, id: string, revision: number, live: number) => {
  const r = rated(live);
  const g = jobGrant(ctx(), {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId,
    tables: ['billing_statements', 'billing_statement_lines'],
    inactiveOk: true,
    codes: { lineage: 'STATEMENT_CONFLICT' },
  });
  const next = rerateStatement(
    g,
    {
      orgId,
      id,
      revision,
      catalogVersion: 1,
      result: r,
      ratingInputHash: 'b'.repeat(64),
      raterVersion: RATER_VERSION,
      covers,
      now: rk.kit.clock.now(),
    },
    newId,
  );
  await g.commit();
  return next;
};

describe('the statement tables', () => {
  it('references the org, the usage period and the statement', async () => {
    const fks = async (table: string) =>
      (
        await all<{ table: string; from: string; to: string }>(
          db(),
          `SELECT "table", "from", "to" FROM pragma_foreign_key_list('${table}') ORDER BY id, seq`,
        )
      ).map((f) => `${f.from}>${f.table}.${f.to}`);
    expect(await fks('billing_periods')).toEqual([
      'org_id>usage_periods.org_id',
      'start_ms>usage_periods.start_ms',
      'org_id>orgs.id',
    ]);
    expect(await fks('billing_statements')).toEqual([
      'replaces_id>billing_statements.id',
      'org_id>orgs.id',
    ]);
    expect(await fks('billing_statement_lines')).toEqual([
      'statement_id>billing_statements.id',
      'org_id>billing_statements.org_id',
    ]);
  });

  it('refuses a zero-length period, a negative total and a second statement for a key', async () => {
    const { orgId, s } = await orgWithStatement();
    const insert = (id: string, total: number, reissue: number) =>
      run(
        db(),
        `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, period_start_ms, period_end_ms,
           time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash, rater_version,
           evidence_json, rated_at, created_at)
         VALUES (?, ?, 'period', '2026-11', ?, 0, 1, 'UTC', 1, 0, 0, ?, ?, 1, '{}', 0, 0)`,
        [id, orgId, reissue, total, 'c'.repeat(64)],
      );
    await expect(insert('dup', 0, 0)).rejects.toThrow(/UNIQUE/);
    await expect(insert('neg', -1, 1)).rejects.toThrow(/CHECK/);
    await expect(
      run(db(), `UPDATE billing_statements SET period_end_ms = 0 WHERE id = ?`, [s.id]),
    ).rejects.toThrow(/CHECK/);
  });

  it('keeps a line out unless its statement and org match', async () => {
    const { s } = await orgWithStatement();
    await expect(
      run(
        db(),
        `INSERT INTO billing_statement_lines (id, statement_id, org_id, statement_revision, position, kind, timing,
           amount_minor, covers_start_ms, covers_end_ms) VALUES ('x', ?, 'other-org', 0, 99, 'plan', 'advance', 1, 0, 1)`,
        [s.id],
      ),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe('a statement and its lines', () => {
  it('lands with its lines in the order and the covers the rater gave', async () => {
    const { orgId, s } = await orgWithStatement();
    const got = await statementWithLines(db(), orgId, s.id);
    expect(got).toMatchObject({
      id: s.id,
      revision: 0,
      status: 'rated',
      totalMinor: s.result.total,
      subtotalMinor: s.result.subtotalMinor,
    });
    expect(got?.lines.map((l) => [l.kind, l.timing, l.amountMinor])).toEqual(
      s.result.lines.map((l) => [l.kind, l.timing, l.amountMinor]),
    );
    const adv = got?.lines.find((l) => l.timing === 'advance');
    expect([adv?.coversStartMs, adv?.coversEndMs]).toEqual([END, NEXT_END]);
  });

  it('writes no line when its statement is not inserted', async () => {
    const { orgId } = await rk.org(['org_admin']);
    const s = statement(`bst-${++seq}`, 3000);
    const g = grantOf(orgId, ['billing_statements', 'billing_statement_lines']);
    insertStatement(g, s, newId, [{ render: () => '0' }]);
    await g.commit();
    expect(await first(db(), 'SELECT 1 FROM billing_statements WHERE id = ?', [s.id])).toBeNull();
    expect(
      await first(db(), 'SELECT 1 FROM billing_statement_lines WHERE statement_id = ?', [s.id]),
    ).toBeNull();
  });
});

describe('re-rating', () => {
  it('replaces the figures and the lines and moves the revision', async () => {
    const { orgId, s } = await orgWithStatement(3000);
    expect(await rerate(orgId, s.id, 0, 6000)).toBe(1);
    const got = await statementWithLines(db(), orgId, s.id);
    expect(got?.revision).toBe(1);
    expect(got?.ratingInputHash).toBe('b'.repeat(64));
    expect(got?.totalMinor).toBe(rated(6000).total);
    expect(got?.lines).toHaveLength(rated(6000).lines.length);
    const rows = await all<{ statement_revision: number }>(
      db(),
      'SELECT DISTINCT statement_revision FROM billing_statement_lines WHERE statement_id = ?',
      [s.id],
    );
    expect(rows.map((r) => r.statement_revision)).toEqual([1]);
  });

  it('writes nothing for a loser of the compare-and-set', async () => {
    const { orgId, s } = await orgWithStatement(3000);
    await rerate(orgId, s.id, 0, 6000);
    const before = await statementWithLines(db(), orgId, s.id);
    await expect(rerate(orgId, s.id, 0, 9000)).rejects.toMatchObject({
      code: 'STATEMENT_CONFLICT',
    });
    expect(await statementWithLines(db(), orgId, s.id)).toEqual(before);
  });

  it('refuses a statement that is no longer rated', async () => {
    const { orgId, s } = await orgWithStatement();
    await run(db(), "UPDATE billing_statements SET status = 'approved' WHERE id = ?", [s.id]);
    await expect(rerate(orgId, s.id, 0, 6000)).rejects.toMatchObject({
      code: 'STATEMENT_CONFLICT',
    });
    const got = await statementWithLines(db(), orgId, s.id);
    expect(got?.revision).toBe(0);
    expect(got?.lines).toHaveLength(s.result.lines.length);
  });
});

describe('periods', () => {
  async function orgWithPeriod() {
    const { orgId } = await rk.org(['org_admin']);
    const now = rk.kit.clock.now();
    await run(
      db(),
      `INSERT INTO usage_periods (org_id, start_ms, end_ms, month, time_zone, created_at) VALUES (?, ?, ?, '2026-11', 'UTC', ?)`,
      [orgId, START, END, now],
    );
    const g = grantOf(orgId, ['billing_periods']);
    const p = {
      startMs: START,
      endMs: END,
      month: '2026-11',
      timeZone: 'UTC',
      dueAt: END + 6 * 3_600_000,
      now,
    };
    addPeriod(g, p);
    addPeriod(g, p);
    await g.commit();
    return orgId;
  }

  it('seeds once and lists it as due after its close time', async () => {
    const orgId = await orgWithPeriod();
    const due = END + 6 * 3_600_000;
    expect((await duePeriods(db(), due - 1, 1000)).map((p) => p.org_id)).not.toContain(orgId);
    expect((await duePeriods(db(), due, 1000)).map((p) => p.org_id)).toContain(orgId);
    expect(await periodRow(db(), orgId, START)).toMatchObject({
      status: 'open',
      revision: 0,
      attempts: 0,
    });
  });

  it('defers once per revision and counts the attempt', async () => {
    const orgId = await orgWithPeriod();
    const d = { startMs: START, revision: 0, dueAt: END + 9 * 3_600_000, code: 'USAGE_UNSETTLED' };
    expect(await deferPeriod(ctx(), orgId, d)).toBe(true);
    expect(await deferPeriod(ctx(), orgId, d)).toBe(false);
    expect(await periodRow(db(), orgId, START)).toMatchObject({
      revision: 1,
      attempts: 1,
      last_code: 'USAGE_UNSETTLED',
      due_at: d.dueAt,
    });
  });

  it('closes against its revision, or the statement beside it is not written', async () => {
    const orgId = await orgWithPeriod();
    const now = rk.kit.clock.now();
    const close = async (revision: number) => {
      const s = statement(`bst-${++seq}`, 3000);
      const g = grantOf(orgId, [
        'billing_periods',
        'billing_statements',
        'billing_statement_lines',
      ]);
      closePeriod(g, { startMs: START, revision, statementId: s.id, now });
      insertStatement(g, s, newId);
      await g.commit();
      return s.id;
    };
    await expect(close(5)).rejects.toThrow();
    expect(
      await first(db(), 'SELECT 1 FROM billing_statements WHERE org_id = ?', [orgId]),
    ).toBeNull();
    const id = await close(0);
    expect(await periodRow(db(), orgId, START)).toMatchObject({
      status: 'closed',
      statement_id: id,
      revision: 1,
    });
    expect((await statementWithLines(db(), orgId, id))?.lines.length).toBeGreaterThan(0);
  });
});
