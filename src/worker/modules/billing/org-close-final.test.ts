import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { RATER_VERSION, rateStatement } from '../../../shared/billing/rate/rate-statement.ts';
import { CATALOG_V1 as catalog } from '../../../shared/catalog/v1.ts';
import { createApp } from '../../app.ts';
import { jobGrant } from '../../platform/authority.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { daysBetween, periodOf } from '../usage/periods.ts';
import { addPeriod, closePeriod, periodRow } from './repo-periods.ts';
import { insertStatement } from './repo-statement-write.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const db = () => rk.kit.env.DB;
const NOON = Date.UTC(2030, 5, 10, 19);
const START = Date.UTC(2030, 5, 1, 7);
const END = Date.UTC(2030, 6, 1, 7);
let seq = 0;

/** A standard-plan org with its June period open. */
async function orgWithOpenPeriod() {
  rk.kit.clock.set(NOON);
  const admin = await rk.org(['org_admin']);
  const { orgId } = admin;
  await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [orgId]);
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, hold_until, change_kind)
     VALUES (?, ?, 1, 'standard', 'month', 'active', ?, NULL, 'admin')`,
    [`fsub-${++seq}`, orgId, START],
  );
  await run(
    db(),
    "INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, 'emails', '2030-06-05', 5000000)",
    [orgId],
  );
  await run(
    db(),
    `INSERT OR IGNORE INTO usage_periods (org_id, start_ms, end_ms, month, time_zone, created_at) VALUES (?, ?, ?, '2030-06', 'America/Los_Angeles', ?)`,
    [orgId, START, END, NOON],
  );
  const g = grantOf(orgId, ['billing_periods']);
  addPeriod(g, {
    startMs: START,
    endMs: END,
    month: '2030-06',
    timeZone: 'America/Los_Angeles',
    dueAt: END + 6 * 3_600_000,
    now: NOON,
  });
  await g.commit();
  return { orgId, headers: fake.apiKey({ orgId, scopes: ['billing:write'] }) };
}

const grantOf = (orgId: string, tables: string[]) =>
  jobGrant(jobCtxOf(rk.kit), {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId,
    tables,
    inactiveOk: true,
  });

const closeCall = (orgId: string, headers: Record<string, string>, env = rk.kit.env) =>
  app.request(`/api/v1/orgs/${orgId}/billing/close`, { method: 'POST', headers }, env);

/** What the tick would write for the period: closes it with a period statement. */
async function tickCloses(orgId: string) {
  const s = rateStatement(
    {
      catalog,
      plan: 'standard',
      interval: 'month',
      days: 30,
      usage: { live_passes: 0, passes_issued: 0, emails: 0 },
    },
    {
      catalog,
      plan: 'standard',
      interval: 'month',
      days: 31,
      usage: { live_passes: 0, passes_issued: 0, emails: 0 },
    },
  );
  const id = `tick-${++seq}`;
  const g = grantOf(orgId, ['billing_periods', 'billing_statements', 'billing_statement_lines']);
  closePeriod(g, { startMs: START, revision: 0, statementId: id, now: NOON });
  insertStatement(
    g,
    {
      id,
      kind: 'period',
      periodKey: '2030-06',
      reissue: 0,
      replacesId: null,
      periodStartMs: START,
      periodEndMs: END,
      timeZone: 'America/Los_Angeles',
      zoneFallback: false,
      catalogVersion: 1,
      result: s,
      ratingInputHash: 'b'.repeat(64),
      raterVersion: RATER_VERSION,
      covers: { arrears: [START, END], advance: [END, END + 1] },
      now: NOON,
    },
    () => `tl-${++seq}`,
  );
  await g.commit();
  return id;
}

const statementsOf = (orgId: string) =>
  all<{ id: string; kind: string; period_key: string }>(
    db(),
    'SELECT id, kind, period_key FROM billing_statements WHERE org_id = ?',
    [orgId],
  );

describe('the final statement', () => {
  it('is the arrears alone and closes the open period', async () => {
    const o = await orgWithOpenPeriod();
    const res = await closeCall(o.orgId, o.headers);
    expect(res.status).toBe(200);
    const out = (await res.json()) as { finalStatement: { totalMinor: number } };
    const rows = await statementsOf(o.orgId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'final', period_key: '2030-06' });
    const lines = await all<{ kind: string; timing: string; amount_minor: number }>(
      db(),
      'SELECT kind, timing, amount_minor FROM billing_statement_lines WHERE statement_id = ?',
      [rows[0]?.id],
    );
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.timing === 'arrears')).toBe(true);
    const total = await first<{ total_minor: number }>(
      db(),
      'SELECT total_minor FROM billing_statements WHERE id = ?',
      [rows[0]?.id],
    );
    expect(total?.total_minor).toBe(out.finalStatement.totalMinor);
    expect(total?.total_minor).toBeGreaterThan(0);
    expect(await periodRow(db(), o.orgId, START)).toMatchObject({
      status: 'closed',
      statement_id: rows[0]?.id,
    });
    expect(
      await first(
        db(),
        "SELECT id FROM audit_log WHERE org_id = ? AND action = 'org.billing_close'",
        [o.orgId],
      ),
    ).not.toBeNull();
  });

  it('loses to the tick when it closes the period between the reads and the write: one close, one statement', async () => {
    const o = await orgWithOpenPeriod();
    let tickId = '';
    let fired = false;
    const real = rk.kit.env.DB;
    const sqlOf = new WeakMap<object, string>();
    const proxy = new Proxy(real, {
      get(target, prop) {
        if (prop === 'prepare')
          return (sql: string) => {
            const track = (st: D1PreparedStatement): D1PreparedStatement => {
              const wrapped: D1PreparedStatement = new Proxy(st, {
                get(t, p) {
                  if (p === 'bind') return (...a: unknown[]) => track(t.bind(...a));
                  const v = Reflect.get(t, p, t);
                  return typeof v === 'function' ? v.bind(t) : v;
                },
              });
              sqlOf.set(wrapped, sql);
              return wrapped;
            };
            return track(target.prepare(sql));
          };
        if (prop === 'batch')
          return async (stmts: D1PreparedStatement[]) => {
            const writes = stmts.some((s) =>
              sqlOf.get(s)?.includes('INSERT INTO billing_statements'),
            );
            if (writes && !fired) {
              fired = true;
              tickId = await tickCloses(o.orgId);
            }
            return target.batch(stmts);
          };
        const v = Reflect.get(target, prop, target);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const res = await closeCall(o.orgId, o.headers, { ...rk.kit.env, DB: proxy });
    expect(fired).toBe(true);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('BILLING_CHANGED');
    const rows = await statementsOf(o.orgId);
    expect(rows.map((r) => r.id)).toEqual([tickId]);
    expect(await periodRow(db(), o.orgId, START)).toMatchObject({
      status: 'closed',
      statement_id: tickId,
    });
    const active = await first(
      db(),
      "SELECT id FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
      [o.orgId],
    );
    expect(active).not.toBeNull();
  });
});

describe('a second final in one month', () => {
  const LATER = NOON + 10 * 86_400_000;
  const addEmails = (orgId: string, day: string, n: number) =>
    run(
      db(),
      "INSERT INTO usage_daily (org_id, meter, local_day, quantity) VALUES (?, 'emails', ?, ?)",
      [orgId, day, n],
    );
  const finalsOf = (orgId: string) =>
    all<{
      reissue: number;
      status: string;
      period_start_ms: number;
      period_end_ms: number;
      total_minor: number;
    }>(
      db(),
      "SELECT reissue, status, period_start_ms, period_end_ms, total_minor FROM billing_statements WHERE org_id = ? AND kind = 'final' ORDER BY reissue",
      [orgId],
    );

  it('close, reopen, close bills the month once: the second starts where the first ended', async () => {
    const o = await orgWithOpenPeriod();
    expect((await closeCall(o.orgId, o.headers)).status).toBe(200);
    rk.kit.clock.set(LATER);
    await addEmails(o.orgId, '2030-06-15', 3_000_000);
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, hold_until, change_kind)
       VALUES (?, ?, 1, 'standard', 'month', 'active', ?, NULL, 'admin')`,
      [`fsub-${++seq}`, o.orgId, NOON],
    );
    expect((await closeCall(o.orgId, o.headers)).status).toBe(200);
    const rows = await finalsOf(o.orgId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ reissue: 0, period_start_ms: START, period_end_ms: NOON });
    expect(rows[1]).toMatchObject({ reissue: 1, period_start_ms: NOON, period_end_ms: LATER });
    expect(rows.every((r) => r.status !== 'void')).toBe(true);

    // The same usage closed once at the later time bills the same sum.
    rk.kit.clock.set(NOON);
    const twin = await orgWithOpenPeriod();
    await addEmails(twin.orgId, '2030-06-15', 3_000_000);
    rk.kit.clock.set(LATER);
    expect((await closeCall(twin.orgId, twin.headers)).status).toBe(200);
    const [single] = await finalsOf(twin.orgId);
    expect((rows[0]?.total_minor ?? 0) + (rows[1]?.total_minor ?? 0)).toBe(single?.total_minor);
  });

  it('answers and audits the second final, not the month rated whole (S1 R4)', async () => {
    const o = await orgWithOpenPeriod();
    const first1 = (await (await closeCall(o.orgId, o.headers)).json()) as {
      finalStatement: { totalMinor: number };
    };
    rk.kit.clock.set(LATER);
    await addEmails(o.orgId, '2030-06-15', 3_000_000);
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, hold_until, change_kind)
       VALUES (?, ?, 1, 'standard', 'month', 'active', ?, NULL, 'admin')`,
      [`fsub-${++seq}`, o.orgId, NOON],
    );
    const res = await closeCall(o.orgId, o.headers);
    const body = (await res.json()) as {
      finalStatement: { totalMinor: number; lines: { kind: string; amountMinor: number }[] };
    };
    const [a, b] = await finalsOf(o.orgId);
    expect(first1.finalStatement.totalMinor).toBe(a?.total_minor);
    expect(b?.total_minor).not.toBe(a?.total_minor);
    expect(body.finalStatement.totalMinor).toBe(b?.total_minor);
    expect(body.finalStatement.lines.reduce((n, l) => n + l.amountMinor, 0)).toBe(b?.total_minor);
    const audit = await all<{ detail: string }>(
      db(),
      "SELECT detail FROM audit_log WHERE action = 'org.billing_close' AND org_id = ? ORDER BY rowid",
      [o.orgId],
    );
    expect(JSON.parse(audit.at(-1)?.detail ?? '{}').totalMinor).toBe(b?.total_minor);
  });
});

describe('a zone change before the close', () => {
  it('closes the stored open period, not the one the new zone computes', async () => {
    const o = await orgWithOpenPeriod();
    await run(
      db(),
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'org.timeZone', ?, NULL, ?)",
      [`org:${o.orgId}`, JSON.stringify('Asia/Tokyo'), NOON],
    );
    clearSettingsCache(db());
    const res = await closeCall(o.orgId, o.headers);
    expect(res.status).toBe(200);
    const [row] = await statementsOf(o.orgId);
    expect(row).toMatchObject({ kind: 'final', period_key: '2030-06' });
    expect(await periodRow(db(), o.orgId, START)).toMatchObject({
      status: 'closed',
      statement_id: row?.id,
    });
  });

  it('spends no credit: the final carries no credit line and the credit stays whole (S1 R2)', async () => {
    const o = await orgWithOpenPeriod();
    // The stored period's local days, so its usage is read back.
    const june = periodOf('2030-06', 'America/Los_Angeles');
    for (const d of daysBetween(june, 'America/Los_Angeles', june.startMs, june.endMs))
      await run(
        db(),
        'INSERT INTO usage_day_bounds (org_id, local_day, start_ms, end_ms) VALUES (?, ?, ?, ?)',
        [o.orgId, d.localDay, d.startMs, d.endMs],
      );
    await run(
      db(),
      `INSERT INTO billing_credits (id, org_id, amount_minor, remaining_minor, reason, note, idempotency_key, created_by_kind, created_by, created_at, updated_at)
       VALUES (?, ?, 500, 500, 'goodwill', 'n', ?, 'user', 'u', 0, 0)`,
      [`zcr-${o.orgId}`, o.orgId, `zk-${o.orgId}`],
    );
    await run(
      db(),
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'org.timeZone', ?, NULL, ?)",
      [`org:${o.orgId}`, JSON.stringify('Asia/Tokyo'), NOON],
    );
    clearSettingsCache(db());
    const res = await closeCall(o.orgId, o.headers);
    expect(res.status).toBe(200);
    const [row] = await statementsOf(o.orgId);
    expect(row).toMatchObject({ kind: 'final', period_key: '2030-06' });
    const credit = await first<{ remaining_minor: number }>(
      db(),
      'SELECT remaining_minor FROM billing_credits WHERE org_id = ?',
      [o.orgId],
    );
    expect(credit?.remaining_minor).toBe(500);
    const lines = await all<{ kind: string }>(
      db(),
      "SELECT kind FROM billing_statement_lines WHERE statement_id = ? AND kind IN ('credit','credit_carry')",
      [row?.id],
    );
    expect(lines).toHaveLength(0);
  });
});
