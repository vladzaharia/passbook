import { beforeAll, describe, expect, it } from 'vitest';
import { RATER_VERSION, rateStatement } from '../../../shared/billing/rate/rate-statement.ts';
import { CATALOG_V1 as catalog } from '../../../shared/catalog/v1.ts';
import { jobGrant } from '../../platform/authority.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { addPeriod, closePeriod, deferPeriod, duePeriods, periodRow } from './repo-periods.ts';
import {
  insertStatement,
  type NewStatement,
  rerateStatement,
  rerateStatementJob,
} from './repo-statement-write.ts';
import { orgStatementWithLines, statementLines, statementWithLines } from './repo-statements.ts';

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
  return rerateStatementJob(
    ctx(),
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
      'org_id>billing_statements.org_id',
      'org_id>orgs.id',
    ]);
    expect(await fks('billing_statement_lines')).toEqual([
      'statement_id>billing_statements.id',
      'org_id>billing_statements.org_id',
    ]);
  });

  it('refuses a zero-length period, a negative total and a second statement for a key', async () => {
    const { orgId, s } = await orgWithStatement();
    const insert = (id: string, total: number, reissue: number, kind = 'period') =>
      run(
        db(),
        `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, period_start_ms, period_end_ms,
           time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash, rater_version,
           evidence_json, rated_at, created_at)
         VALUES (?, ?, ?, '2026-11', ?, 0, 1, 'UTC', 1, 0, 0, ?, ?, 1, '{}', 0, 0)`,
        [id, orgId, kind, reissue, total, 'c'.repeat(64)],
      );
    await expect(insert('dup', 0, 0)).rejects.toThrow(/UNIQUE/);
    await expect(insert('neg', -1, 0, 'one_off')).rejects.toThrow(/CHECK/);
    await expect(
      run(
        db(),
        `UPDATE billing_statements SET total_minor = -1, revision = revision + 1 WHERE id = ?`,
        [s.id],
      ),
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

const FIXED = /BILLING_STATEMENT_FIXED/;
const setStatus = (id: string, status: string) =>
  run(db(), 'UPDATE billing_statements SET status = ? WHERE id = ?', [status, id]);
const insertRaw = (
  orgId: string,
  id: string,
  x: { kind?: string; key?: string; reissue?: number; replaces?: string | null; status?: string },
) =>
  run(
    db(),
    `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, replaces_id, status, period_start_ms,
       period_end_ms, time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash,
       rater_version, evidence_json, rated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, 'UTC', 1, 0, 0, 0, ?, 1, '{}', 0, 0)`,
    [
      id,
      orgId,
      x.kind ?? 'period',
      x.key ?? '2026-10',
      x.reissue ?? 0,
      x.replaces ?? null,
      x.status ?? 'rated',
      'd'.repeat(64),
    ],
  );

describe('immutability', () => {
  it('lets a rated statement re-rate only with a revision bump, then fixes it once approved', async () => {
    const { s } = await orgWithStatement();
    await expect(
      run(db(), 'UPDATE billing_statements SET total_minor = 5 WHERE id = ?', [s.id]),
    ).rejects.toThrow(FIXED);
    await run(
      db(),
      'UPDATE billing_statements SET total_minor = 5, revision = revision + 1 WHERE id = ?',
      [s.id],
    );
    await setStatus(s.id, 'approved');
    await expect(
      run(
        db(),
        'UPDATE billing_statements SET total_minor = 6, revision = revision + 1 WHERE id = ?',
        [s.id],
      ),
    ).rejects.toThrow(FIXED);
    await expect(
      run(db(), 'UPDATE billing_statements SET rating_input_hash = ? WHERE id = ?', [
        'e'.repeat(64),
        s.id,
      ]),
    ).rejects.toThrow(FIXED);
  });

  it('fixes identity, bounds and zone, and moves the status only forward', async () => {
    const { s } = await orgWithStatement();
    for (const col of [
      "kind = 'final'",
      "period_key = '2026-12'",
      'period_start_ms = 1',
      "time_zone = 'UTC'",
    ])
      await expect(
        run(db(), `UPDATE billing_statements SET ${col} WHERE id = ?`, [s.id]),
      ).rejects.toThrow(FIXED);
    await setStatus(s.id, 'issued');
    await expect(setStatus(s.id, 'rated')).rejects.toThrow(FIXED);
    await expect(setStatus(s.id, 'approved')).rejects.toThrow(FIXED);
    await setStatus(s.id, 'paid');
    await expect(setStatus(s.id, 'void')).rejects.toThrow(FIXED);
    await expect(setStatus(s.id, 'issued')).rejects.toThrow(FIXED);
  });

  it('sets a time once and lets the note change only until issue', async () => {
    const { s } = await orgWithStatement();
    await run(db(), "UPDATE billing_statements SET note = 'a', approved_at = 5 WHERE id = ?", [
      s.id,
    ]);
    await expect(
      run(db(), 'UPDATE billing_statements SET approved_at = 6 WHERE id = ?', [s.id]),
    ).rejects.toThrow(FIXED);
    await run(db(), "UPDATE billing_statements SET note = 'b' WHERE id = ?", [s.id]);
    await setStatus(s.id, 'issued');
    await expect(
      run(db(), "UPDATE billing_statements SET note = 'c' WHERE id = ?", [s.id]),
    ).rejects.toThrow(FIXED);
  });

  it('keeps a statement and its lines from being deleted or changed', async () => {
    const { s } = await orgWithStatement();
    await expect(run(db(), 'DELETE FROM billing_statements WHERE id = ?', [s.id])).rejects.toThrow(
      FIXED,
    );
    await expect(
      run(db(), 'DELETE FROM billing_statement_lines WHERE statement_id = ?', [s.id]),
    ).rejects.toThrow(FIXED);
    await expect(
      run(db(), 'UPDATE billing_statement_lines SET amount_minor = 0 WHERE statement_id = ?', [
        s.id,
      ]),
    ).rejects.toThrow(FIXED);
  });

  it('adds a line only to the current revision of a rated statement', async () => {
    const { s } = await orgWithStatement();
    const line = (revision: number, position: number) =>
      run(
        db(),
        `INSERT INTO billing_statement_lines (id, statement_id, org_id, statement_revision, position, kind, timing,
           amount_minor, covers_start_ms, covers_end_ms)
         SELECT ?, id, org_id, ?, ?, 'plan', 'advance', 1, 0, 1 FROM billing_statements WHERE id = ?`,
        [`ln-${++seq}`, revision, position, s.id],
      );
    await expect(line(1, 90)).rejects.toThrow(FIXED);
    await line(0, 90);
    await setStatus(s.id, 'approved');
    await expect(line(0, 91)).rejects.toThrow(FIXED);
  });
});

describe('the keys and lines', () => {
  it('points a reissue at a statement of the same org, and only a reissue', async () => {
    const a = await orgWithStatement();
    const b = await rk.org(['org_admin']);
    await insertRaw(a.orgId, 'rep-ok', {
      key: '2026-11',
      reissue: 1,
      replaces: a.s.id,
      kind: 'one_off',
    });
    await expect(
      insertRaw(b.orgId, 'rep-x', {
        key: '2026-11',
        reissue: 1,
        replaces: a.s.id,
        kind: 'one_off',
      }),
    ).rejects.toThrow(/FOREIGN KEY/);
    await expect(
      insertRaw(a.orgId, 'rep-r', { key: '2026-09', reissue: 1, kind: 'one_off' }),
    ).rejects.toThrow(/CHECK/);
    await expect(
      insertRaw(a.orgId, 'rep-n', {
        key: '2026-09',
        reissue: 0,
        replaces: a.s.id,
        kind: 'one_off',
      }),
    ).rejects.toThrow(/CHECK/);
  });

  it('refuses a line kind the rater does not write', async () => {
    const { s } = await orgWithStatement();
    await expect(
      run(
        db(),
        `INSERT INTO billing_statement_lines (id, statement_id, org_id, statement_revision, position, kind, timing,
           amount_minor, covers_start_ms, covers_end_ms)
         SELECT 'badkind', id, org_id, 0, 77, 'bogus', 'advance', 1, 0, 1 FROM billing_statements WHERE id = ?`,
        [s.id],
      ),
    ).rejects.toThrow(/CHECK/);
  });

  it('finds an org lines by an index', async () => {
    const plan = await all<{ detail: string }>(
      db(),
      "EXPLAIN QUERY PLAN SELECT id FROM billing_statement_lines WHERE org_id = 'o' ORDER BY statement_id",
    );
    expect(plan.map((p) => p.detail).join(' ')).toContain('billing_statement_lines_org');
  });

  it('never holds a final and a period statement for one month', async () => {
    const { orgId } = await rk.org(['org_admin']);
    await insertRaw(orgId, 'p-1', { kind: 'period', key: '2026-10' });
    await expect(insertRaw(orgId, 'f-1', { kind: 'final', key: '2026-10' })).rejects.toThrow(
      /BILLING_PERIOD_STATEMENT_TAKEN/,
    );
    await insertRaw(orgId, 'f-other', { kind: 'final', key: '2026-09' });
    // A reissue that names the statement it replaces is fine, as is a month whose other statement is void.
    await insertRaw(orgId, 'p-2', { kind: 'period', key: '2026-10', reissue: 1, replaces: 'p-1' });
    await setStatus('p-1', 'void');
    await setStatus('p-2', 'void');
    await insertRaw(orgId, 'f-2', { kind: 'final', key: '2026-10' });
    await expect(insertRaw(orgId, 'p-3', { kind: 'period', key: '2026-10' })).rejects.toThrow(
      /BILLING_PERIOD_STATEMENT_TAKEN/,
    );
  });
});

describe('what an org reads', () => {
  it('hides a statement until it is issued, then leaves out the admin fields', async () => {
    const { orgId, s } = await orgWithStatement();
    await run(db(), "UPDATE billing_statements SET note = 'internal' WHERE id = ?", [s.id]);
    expect(await orgStatementWithLines(db(), orgId, s.id)).toBeNull();
    await setStatus(s.id, 'approved');
    expect(await orgStatementWithLines(db(), orgId, s.id)).toBeNull();
    await setStatus(s.id, 'issued');
    const got = await orgStatementWithLines(db(), orgId, s.id);
    expect(got?.lines.length).toBeGreaterThan(0);
    expect(got).toMatchObject({ id: s.id, status: 'issued' });
    for (const k of [
      'note',
      'ratingInputHash',
      'raterVersion',
      'evidence',
      'ratedAt',
      'approvedAt',
    ])
      expect(got).not.toHaveProperty(k);
    expect(await statementWithLines(db(), orgId, s.id)).toHaveProperty('note', 'internal');
  });

  it('reads lines only inside the org', async () => {
    const { orgId, s } = await orgWithStatement();
    const other = await rk.org(['org_admin']);
    expect((await statementLines(db(), orgId, s.id, 0)).length).toBeGreaterThan(0);
    expect(await statementLines(db(), other.orgId, s.id, 0)).toEqual([]);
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

describe('composing a re-rate', () => {
  const grant = (orgId: string) =>
    jobGrant(ctx(), {
      purpose: BILLING_PERIOD_JOB_PURPOSE,
      job: 'billing-period',
      orgId,
      tables: [
        'billing_statements',
        'billing_statement_lines',
        'billing_credit_applications',
        'billing_statement_actions',
      ],
      inactiveOk: true,
      codes: { lineage: 'STATEMENT_CONFLICT' },
    });
  const input = (id: string, revision: number, live: number) => ({
    id,
    revision,
    catalogVersion: 1,
    result: rated(live),
    ratingInputHash: 'b'.repeat(64),
    raterVersion: RATER_VERSION,
    covers,
    now: rk.kit.clock.now(),
  });

  it('puts two re-rates in the caller grant and commits them together', async () => {
    const { orgId, s } = await orgWithStatement(3000);
    const t = statement(`bst-${++seq}`, 3000);
    t.periodKey = '2026-12';
    const gi = grantOf(orgId, ['billing_statements', 'billing_statement_lines']);
    insertStatement(gi, t, newId);
    await gi.commit();
    const g = grant(orgId);
    expect(rerateStatement(g, { orgId, ...input(s.id, 0, 6000) }, newId)).toBe(1);
    expect(rerateStatement(g, { orgId, ...input(t.id, 0, 6000) }, newId)).toBe(1);
    await g.commit();
    expect((await statementWithLines(db(), orgId, s.id))?.revision).toBe(1);
    expect((await statementWithLines(db(), orgId, t.id))?.revision).toBe(1);
  });

  it('rolls the first re-rate back when the second loses its compare-and-set', async () => {
    const { orgId, s } = await orgWithStatement(3000);
    const t = statement(`bst-${++seq}`, 3000);
    t.periodKey = '2026-12';
    const gi = grantOf(orgId, ['billing_statements', 'billing_statement_lines']);
    insertStatement(gi, t, newId);
    await gi.commit();
    const g = grant(orgId);
    rerateStatement(g, { orgId, ...input(s.id, 0, 6000) }, newId);
    rerateStatement(g, { orgId, ...input(t.id, 7, 6000) }, newId);
    await expect(g.commit()).rejects.toMatchObject({ code: 'STATEMENT_CONFLICT' });
    expect((await statementWithLines(db(), orgId, s.id))?.revision).toBe(0);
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
