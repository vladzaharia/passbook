import { beforeAll, describe, expect, it } from 'vitest';
import { RATER_VERSION, rateStatement } from '../../../shared/billing/rate/rate-statement.ts';
import { CATALOG_V1 as catalog } from '../../../shared/catalog/v1.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { jobGrant } from '../../platform/authority.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { dailyMoneyRetention, handleMoneyRetention, retainUntil } from './jobs-money-retention.ts';
import { deleteMoneyRows } from './repo-money-retention.ts';
import { insertStatement } from './repo-statement-write.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

const db = () => rk.kit.env.DB;
const DAY = 86_400_000;
const START = Date.UTC(2030, 4, 1);
const END = Date.UTC(2030, 5, 1);
const PURGED = Date.UTC(2030, 5, 10, 20);
const AUCKLAND = 'Pacific/Auckland';
let seq = 0;

/** A purged org (deleted, purge started) with one statement, its lines and one credit, in `zone`. */
async function purgedOrg(zone = AUCKLAND) {
  const { orgId } = await rk.org(['org_admin']);
  const now = rk.kit.clock.now();
  const result = rateStatement(
    {
      catalog,
      plan: 'standard',
      interval: 'month',
      days: 30,
      usage: { live_passes: 0, passes_issued: 0, emails: 5_000_000 },
    },
    {
      catalog,
      plan: 'standard',
      interval: 'month',
      days: 31,
      usage: { live_passes: 0, passes_issued: 0, emails: 0 },
    },
  );
  const g = jobGrant(jobCtxOf(rk.kit), {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId,
    tables: ['billing_statements', 'billing_statement_lines'],
    inactiveOk: true,
  });
  insertStatement(
    g,
    {
      id: `mr-st-${++seq}`,
      kind: 'period',
      periodKey: '2030-05',
      reissue: 0,
      replacesId: null,
      periodStartMs: START,
      periodEndMs: END,
      timeZone: zone,
      zoneFallback: false,
      catalogVersion: 1,
      result,
      ratingInputHash: 'c'.repeat(64),
      raterVersion: RATER_VERSION,
      covers: { arrears: [START, END], advance: [END, END + DAY] },
      now,
    },
    () => `mr-ln-${++seq}`,
  );
  await g.commit();
  await run(
    db(),
    `INSERT INTO billing_credits (id, org_id, amount_minor, remaining_minor, reason, note, idempotency_key, created_by_kind, created_by, created_at, updated_at)
     VALUES (?, ?, 500, 500, 'goodwill', 'n', ?, 'user', 'u', ?, ?)`,
    [`mr-cr-${++seq}`, orgId, `mr-k-${seq}`, now, now],
  );
  await run(
    db(),
    "UPDATE orgs SET status = 'deleted', closed_at = 1, purge_after = 2, purge_started_at = 3, purged_at = ? WHERE id = ?",
    [PURGED, orgId],
  );
  return orgId;
}

const rows = async (orgId: string) => ({
  statements: (
    await first<{ n: number }>(
      db(),
      'SELECT COUNT(*) AS n FROM billing_statements WHERE org_id = ?',
      [orgId],
    )
  )?.n,
  lines: (
    await first<{ n: number }>(
      db(),
      'SELECT COUNT(*) AS n FROM billing_statement_lines WHERE org_id = ?',
      [orgId],
    )
  )?.n,
  credits: (
    await first<{ n: number }>(db(), 'SELECT COUNT(*) AS n FROM billing_credits WHERE org_id = ?', [
      orgId,
    ])
  )?.n,
});

const retain = (orgId: string) =>
  handleMoneyRetention({ kind: 'billing.money_retention', orgId }, jobCtxOf(rk.kit));

describe('retainUntil', () => {
  it('is seven calendar years on, at the next local midnight', () => {
    expect(retainUntil(PURGED, AUCKLAND)).toBe(Date.UTC(2037, 5, 11, 12));
    expect(retainUntil(PURGED, 'America/Los_Angeles')).toBe(Date.UTC(2037, 5, 11, 7));
  });

  it('puts 29 February on the 28th when the year has none', () => {
    expect(retainUntil(Date.UTC(2032, 1, 29, 12), 'UTC')).toBe(Date.UTC(2039, 2, 1));
  });
});

describe('money retention', () => {
  it('deletes nothing a day short of seven years, and every money row at seven years, in the stub zone', async () => {
    const orgId = await purgedOrg();
    const other = await purgedOrg();
    const at = retainUntil(PURGED, AUCKLAND);
    expect(await rows(orgId)).toMatchObject({ statements: 1, credits: 1 });
    expect((await rows(orgId)).lines).toBeGreaterThan(0);
    for (const t of [at - DAY, at - 1]) {
      rk.kit.clock.set(t);
      await retain(orgId);
      expect((await rows(orgId)).statements).toBe(1);
    }
    rk.kit.clock.set(at);
    await retain(orgId);
    expect(await rows(orgId)).toEqual({ statements: 0, lines: 0, credits: 0 });
    expect(await rows(other)).toMatchObject({ statements: 1, credits: 1 });
  });

  it('is refused by the grant for a live org', async () => {
    const { orgId } = await rk.org(['org_admin']);
    await expect(deleteMoneyRows(jobCtxOf(rk.kit), orgId)).rejects.toMatchObject({
      code: 'ORG_ACCESS_CHANGED',
    });
  });

  it('keeps the rows of an org on hold, and does not fail the job', async () => {
    const orgId = await purgedOrg();
    await run(
      db(),
      "INSERT INTO retention_holds (id, org_id, placed_by_kind, placed_by, reason, created_at) VALUES (?, ?, 'platform', 'p', 'r', 1)",
      [`mr-hold-${++seq}`, orgId],
    );
    rk.kit.clock.set(retainUntil(PURGED, AUCKLAND) + DAY);
    await expect(deleteMoneyRows(jobCtxOf(rk.kit), orgId)).rejects.toMatchObject({
      code: 'ORG_ACCESS_CHANGED',
    });
    await retain(orgId);
    expect((await rows(orgId)).statements).toBe(1);
  });

  it('the daily hook queues due orgs in one query', async () => {
    const orgId = await purgedOrg();
    rk.kit.clock.set(retainUntil(PURGED, AUCKLAND) + DAY);
    const sent: { kind: string; orgId: string }[] = [];
    const counter = countQueries({
      ...rk.kit.env,
      JOBS: { send: async (m: { kind: string; orgId: string }) => void sent.push(m) },
    } as unknown as typeof rk.kit.env);
    await dailyMoneyRetention({ ...jobCtxOf(rk.kit), env: counter.env });
    expect(counter.count()).toBe(1);
    expect(sent).toContainEqual({ kind: 'billing.money_retention', orgId });
  });

  it('the daily hook leaves an org inside its seven years alone', async () => {
    const orgId = await purgedOrg();
    rk.kit.clock.set(PURGED + 6 * 365 * DAY);
    const sent: { orgId: string }[] = [];
    await dailyMoneyRetention({
      ...jobCtxOf(rk.kit),
      env: {
        ...rk.kit.env,
        JOBS: { send: async (m: { orgId: string }) => void sent.push(m) },
      } as never,
    });
    expect(sent.map((m) => m.orgId)).not.toContain(orgId);
  });
});
