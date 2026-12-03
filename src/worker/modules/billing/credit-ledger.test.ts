import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { periodOf } from '../usage/periods.ts';
import { billableOrg, dueAfter, seedUsage, statementsOf } from './close-test-fixtures.ts';
import { closeOne } from './service-close.ts';
import { rerate } from './service-statements.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);
const db = () => rk.kit.env.DB;
const ctx = () => jobCtxOf(rk.kit);
const ZONE = 'America/Los_Angeles';

/** A small deterministic generator, so a failing sequence can be replayed from its seed. */
const lcg = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

async function addCredit(orgId: string, id: string, amount: number): Promise<void> {
  await run(
    db(),
    `INSERT INTO billing_credits (id, org_id, amount_minor, remaining_minor, reason, note, idempotency_key, created_by_kind, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'goodwill', 'n', ?, 'user', 'u', 0, 0)`,
    [id, orgId, amount, amount, `k-${id}`],
  );
}

interface Ledger {
  id: string;
  amount_minor: number;
  remaining_minor: number;
  applied: number;
}

/** Every unrevoked credit: its balance, and what its applied rows hold. */
const ledger = (orgId: string) =>
  all<Ledger>(
    db(),
    `SELECT c.id, c.amount_minor, c.remaining_minor,
       COALESCE((SELECT SUM(a.amount_minor) FROM billing_credit_applications a
                  WHERE a.credit_id = c.id AND a.state = 'applied'), 0) AS applied
     FROM billing_credits c WHERE c.org_id = ? AND c.revoked_at IS NULL`,
    [orgId],
  );

async function expectInvariant(orgId: string, step: string): Promise<void> {
  for (const c of await ledger(orgId))
    expect(c.remaining_minor, `${step}: ${c.id}`).toBe(c.amount_minor - c.applied);
}

describe('the credit ledger keeps remaining = amount - applied (S2b D5)', () => {
  it('holds through any run of closes and re-rates', async () => {
    for (const seed of [11, 29, 47]) {
      const random = lcg(seed);
      const month = `2027-0${(seed % 3) + 1}`;
      const first_ = periodOf(month, ZONE);
      const orgId = await billableOrg(rk, first_.startMs);
      const periods = await seedUsage(rk, orgId, ZONE, month, 3, { emails: 20000 });
      await addCredit(orgId, `cr-a-${seed}`, 9_000);
      await addCredit(orgId, `cr-b-${seed}`, 30_000);
      let next = 0;
      for (let step = 0; step < 12; step++) {
        const label = `seed ${seed} step ${step}`;
        const rated = await statementsOf(rk, orgId);
        if (next < periods.length && (rated.length === 0 || random() < 0.4)) {
          rk.kit.clock.set(dueAfter(periods[next++] as (typeof periods)[0]));
          expect(await closeOne(ctx(), orgId), label).toBe('closed');
        } else {
          const quantity = [0, 8000, 20000, 40000][Math.floor(random() * 4)] as number;
          await run(
            db(),
            "UPDATE usage_daily SET quantity = ? WHERE org_id = ? AND meter = 'emails'",
            [quantity, orgId],
          );
          const pick = rated[Math.floor(random() * rated.length)];
          const revision = (
            await first<{ revision: number }>(
              db(),
              'SELECT revision FROM billing_statements WHERE id = ?',
              [pick?.id],
            )
          )?.revision;
          await rerate(ctx(), { orgId, statementId: pick?.id ?? '', revision: revision ?? 0 });
        }
        await expectInvariant(orgId, label);
      }
      // Only the current revision of a statement still holds credit: every older revision was reversed.
      const stale = await first<{ n: number }>(
        db(),
        `SELECT COUNT(*) AS n FROM billing_credit_applications a JOIN billing_statements s ON s.id = a.statement_id
         WHERE a.org_id = ? AND a.state = 'applied' AND a.statement_revision <> s.revision`,
        [orgId],
      );
      expect(stale?.n, `seed ${seed}`).toBe(0);
    }
  }, 120_000);

  it('writes one rerate action per new revision, with source system', async () => {
    const month = '2027-04';
    const orgId = await billableOrg(rk, periodOf(month, ZONE).startMs);
    const [p] = await seedUsage(rk, orgId, ZONE, month, 1, { emails: 20000 });
    await addCredit(orgId, 'cr-act', 50_000);
    rk.kit.clock.set(dueAfter(p as NonNullable<typeof p>));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const [s] = await statementsOf(rk, orgId);
    await run(db(), "UPDATE usage_daily SET quantity = 0 WHERE org_id = ? AND meter = 'emails'", [
      orgId,
    ]);
    const out = await rerate(ctx(), { orgId, statementId: s?.id ?? '', revision: 0 });
    expect(out).toEqual({ revision: 1, changed: true });
    const rows = await all<{ fact_key: string; source: string; from_revision: number }>(
      db(),
      'SELECT fact_key, source, from_revision FROM billing_statement_actions WHERE statement_id = ?',
      [s?.id],
    );
    expect(rows).toEqual([{ fact_key: 'rerate:r1', source: 'system', from_revision: 0 }]);
    await expectInvariant(orgId, 'after rerate');
  });
});
