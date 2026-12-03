import { beforeAll, describe, expect, it } from 'vitest';
import { jobGrant } from '../../platform/authority.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { periodOf } from '../usage/periods.ts';
import { billableOrg, dueAfter, seedUsage, statementsOf } from './close-test-fixtures.ts';
import { type CreditChange, reserveCredits, voidApplications } from './repo-credit-ledger.ts';
import { creditsHeldBy } from './repo-statement-input.ts';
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

  const moneyGrant = (orgId: string) =>
    jobGrant(ctx(), {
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

  /** A statement rated against one credit, then approved: the revision moves on while the application stays put. */
  async function approved(month: string, id: string, amount = 50_000, approve = true) {
    const orgId = await billableOrg(rk, periodOf(month, ZONE).startMs);
    const [p] = await seedUsage(rk, orgId, ZONE, month, 1, { emails: 20000 });
    await addCredit(orgId, id, amount);
    rk.kit.clock.set(dueAfter(p as NonNullable<typeof p>));
    expect(await closeOne(ctx(), orgId)).toBe('closed');
    const [s] = await statementsOf(rk, orgId);
    const statementId = s?.id ?? '';
    if (approve)
      await run(
        db(),
        "UPDATE billing_statements SET status = 'approved', revision = revision + 1 WHERE id = ?",
        [statementId],
      );
    const held = await creditsHeldBy(db(), orgId, statementId);
    expect(held.get(id)).toBeGreaterThan(0);
    return { orgId, statementId, held };
  }

  const giveBack = (id: string, held: number, left: number): CreditChange => ({
    id,
    from: left,
    to: left + held,
  });
  const balance = async (id: string) =>
    (
      await first<{ n: number }>(
        db(),
        'SELECT remaining_minor AS n FROM billing_credits WHERE id = ?',
        [id],
      )
    )?.n;

  it('a void after an approve reverses what it gives back', async () => {
    const { orgId, statementId, held } = await approved('2027-05', 'cr-void');
    await run(
      db(),
      "UPDATE billing_statements SET status = 'void', revision = revision + 1 WHERE id = ?",
      [statementId],
    );
    const left = (await balance('cr-void')) ?? -1;
    const g = moneyGrant(orgId);
    voidApplications(g, {
      statementId,
      giveBack: [giveBack('cr-void', held.get('cr-void') ?? 0, left)],
      now: rk.kit.clock.now(),
      gate: [],
      orgId: undefined,
    });
    await g.commit();
    expect(await balance('cr-void')).toBe(50_000);
    await expectInvariant(orgId, 'after void');
    expect((await creditsHeldBy(db(), orgId, statementId)).size).toBe(0);
  });

  it('refuses a give-back that differs from what the void reverses, and changes nothing', async () => {
    const { orgId, statementId, held } = await approved('2027-06', 'cr-skew');
    await run(
      db(),
      "UPDATE billing_statements SET status = 'void', revision = revision + 1 WHERE id = ?",
      [statementId],
    );
    const left = (await balance('cr-skew')) ?? -1;
    const g = moneyGrant(orgId);
    voidApplications(g, {
      statementId,
      giveBack: [giveBack('cr-skew', (held.get('cr-skew') ?? 0) + 1, left)],
      now: rk.kit.clock.now(),
      gate: [],
    });
    await expect(g.commit()).rejects.toBeDefined();
    expect(await balance('cr-skew')).toBe(left);
    await expectInvariant(orgId, 'after refused void');
  });

  it('refuses a void that leaves an applied row without a give-back', async () => {
    const { orgId, statementId } = await approved('2027-07', 'cr-miss');
    await run(
      db(),
      "UPDATE billing_statements SET status = 'void', revision = revision + 1 WHERE id = ?",
      [statementId],
    );
    const left = (await balance('cr-miss')) ?? -1;
    const g = moneyGrant(orgId);
    voidApplications(g, { statementId, giveBack: [], now: rk.kit.clock.now(), gate: [] });
    await expect(g.commit()).rejects.toBeDefined();
    expect(await balance('cr-miss')).toBe(left);
  });

  it('a revoke zeroes the balance then stamps it, and the ledger leaves it out', async () => {
    const { orgId } = await approved('2027-08', 'cr-rev', 10_000_000);
    const left = (await balance('cr-rev')) ?? -1;
    expect(left).toBeGreaterThan(0);
    const g = moneyGrant(orgId);
    g.update('billing_credits', {
      set: { remaining_minor: 0, updated_at: 1 },
      where: { id: 'cr-rev', remaining_minor: left, revoked_at: null },
      require: 'one',
    });
    g.update('billing_credits', {
      set: { revoked_at: 1, revoked_by: 'u' },
      where: { id: 'cr-rev', remaining_minor: 0, revoked_at: null },
    });
    await g.commit();
    expect(await balance('cr-rev')).toBe(0);
    expect((await ledger(orgId)).map((c) => c.id)).not.toContain('cr-rev');
    // A second revoke reads a balance that is gone: it matches no row and aborts.
    const again = moneyGrant(orgId);
    again.update('billing_credits', {
      set: { remaining_minor: 0, updated_at: 2 },
      where: { id: 'cr-rev', remaining_minor: left, revoked_at: null },
      require: 'one',
    });
    await expect(again.commit()).rejects.toBeDefined();
  });

  const revokeNow = async (id: string) => {
    await run(db(), 'UPDATE billing_credits SET remaining_minor = 0 WHERE id = ?', [id]);
    await run(db(), "UPDATE billing_credits SET revoked_at = 1, revoked_by = 'u' WHERE id = ?", [
      id,
    ]);
  };
  const voided = (statementId: string) =>
    run(
      db(),
      "UPDATE billing_statements SET status = 'void', revision = revision + 1 WHERE id = ?",
      [statementId],
    );
  const appliedRows = async (statementId: string) =>
    (
      await first<{ n: number }>(
        db(),
        "SELECT COUNT(*) AS n FROM billing_credit_applications WHERE statement_id = ? AND state = 'applied'",
        [statementId],
      )
    )?.n;

  it('a void reverses a credit revoked since rating and leaves it revoked at 0', async () => {
    const { orgId, statementId } = await approved('2027-09', 'cr-vr', 10_000_000);
    await revokeNow('cr-vr');
    await voided(statementId);
    const g = moneyGrant(orgId);
    voidApplications(g, {
      statementId,
      giveBack: [],
      revoked: ['cr-vr'],
      now: rk.kit.clock.now(),
      gate: [],
    });
    await g.commit();
    expect(await appliedRows(statementId)).toBe(0);
    expect(await balance('cr-vr')).toBe(0);
    const row = await first<{ revoked_at: number | null }>(
      db(),
      'SELECT revoked_at FROM billing_credits WHERE id = ?',
      ['cr-vr'],
    );
    expect(row?.revoked_at).not.toBeNull();
    await expectInvariant(orgId, 'after void of revoked');
  });

  it('a revoke racing the void aborts it rather than reviving the balance', async () => {
    const { orgId, statementId, held } = await approved('2027-10', 'cr-race', 10_000_000);
    await voided(statementId);
    const left = (await balance('cr-race')) ?? -1;
    const g = moneyGrant(orgId);
    voidApplications(g, {
      statementId,
      giveBack: [giveBack('cr-race', held.get('cr-race') ?? 0, left)],
      now: rk.kit.clock.now(),
      gate: [],
    });
    await revokeNow('cr-race');
    await expect(g.commit()).rejects.toBeDefined();
    expect(await balance('cr-race')).toBe(0);
    expect(await appliedRows(statementId)).toBe(1);
  });

  it('a re-rate after a revoke reverses the old application and leaves the credit revoked at 0', async () => {
    const { orgId, statementId } = await approved('2027-11', 'cr-rr', 10_000_000, false);
    await addCredit(orgId, 'cr-rr-other', 10_000_000);
    await revokeNow('cr-rr');
    await run(db(), "UPDATE usage_daily SET quantity = 0 WHERE org_id = ? AND meter = 'emails'", [
      orgId,
    ]);
    const rev =
      (
        await first<{ revision: number }>(
          db(),
          'SELECT revision FROM billing_statements WHERE id = ?',
          [statementId],
        )
      )?.revision ?? 0;
    expect(await rerate(ctx(), { orgId, statementId, revision: rev })).toMatchObject({
      changed: true,
    });
    expect(await balance('cr-rr')).toBe(0);
    expect(
      (
        await first<{ reversed_by: string }>(
          db(),
          "SELECT reversed_by FROM billing_credit_applications WHERE credit_id = 'cr-rr'",
        )
      )?.reversed_by,
    ).toBe('rerate');
    expect([...(await creditsHeldBy(db(), orgId, statementId)).keys()]).toEqual(['cr-rr-other']);
    await expectInvariant(orgId, 'after rerate of revoked');
  });

  it('refuses a credit named in both lists and changes nothing', async () => {
    const { orgId, statementId } = await approved('2027-12', 'cr-both', 10_000_000);
    await revokeNow('cr-both');
    await voided(statementId);
    const g = moneyGrant(orgId);
    voidApplications(g, {
      statementId,
      giveBack: [{ id: 'cr-both', from: 0, to: 100 }],
      revoked: ['cr-both'],
      now: rk.kit.clock.now(),
      gate: [],
    });
    await expect(g.commit()).rejects.toBeDefined();
    expect(await balance('cr-both')).toBe(0);
    expect(await appliedRows(statementId)).toBe(1);
  });

  it('refuses a reserve on a credit revoked between the read and the commit', async () => {
    const orgId = await billableOrg(rk, periodOf('2028-01', ZONE).startMs);
    await addCredit(orgId, 'cr-res', 1_000);
    const g = moneyGrant(orgId);
    reserveCredits(g, [{ id: 'cr-res', from: 1_000, to: 400 }], 1, []);
    await revokeNow('cr-res');
    await run(db(), 'SELECT 1');
    await expect(g.commit()).rejects.toBeDefined();
    expect(await balance('cr-res')).toBe(0);
    const zero = moneyGrant(orgId);
    reserveCredits(zero, [{ id: 'cr-res', from: 0, to: 50 }], 1, []);
    await expect(zero.commit()).rejects.toBeDefined();
    expect(await balance('cr-res')).toBe(0);
  });
});
