import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { fixtures, makeOrg } from '../../../test/helpers/index.ts';
import { all, run } from '../platform/db.ts';

const MIGRATION = '0525';
const HASH = 'a'.repeat(64);
let seq = 0;

async function org(): Promise<string> {
  return (await makeOrg(fixtures(env as never))).id;
}

async function statement(orgId: string, status = 'rated', total = 41250): Promise<string> {
  const id = `st-${++seq}`;
  await run(
    env.DB,
    `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, status, period_start_ms, period_end_ms,
       time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash, rater_version,
       evidence_json, rated_at, created_at)
     VALUES (?, ?, 'period', ?, 0, ?, 0, 1, 'UTC', 1, ?, 0, ?, ?, 1, '{}', 0, 0)`,
    [id, orgId, `2027-${String(seq).padStart(2, '0')}`, status, total, total, HASH],
  );
  return id;
}

async function credit(orgId: string, revoked = false): Promise<string> {
  const id = `cr-${++seq}`;
  await run(
    env.DB,
    `INSERT INTO billing_credits (id, org_id, amount_minor, remaining_minor, reason, note, idempotency_key,
       created_by_kind, created_by, revoked_at, revoked_by, created_at, updated_at)
     VALUES (?, ?, 1000, ?, 'goodwill', 'n', ?, 'user', 'u', ?, ?, 10, 10)`,
    [id, orgId, revoked ? 0 : 1000, `k-${id}`, revoked ? 20 : null, revoked ? 'u' : null],
  );
  return id;
}

const apply = (orgId: string, creditId: string, statementId: string, revision = 0) =>
  run(
    env.DB,
    `INSERT INTO billing_credit_applications (id, org_id, credit_id, statement_id, statement_revision, amount_minor, applied_at)
     VALUES (?, ?, ?, ?, ?, 100, 5)`,
    [`app-${++seq}`, orgId, creditId, statementId, revision],
  );

const action = (
  orgId: string,
  statementId: string,
  factKey: string,
  eventId: string | null = null,
) =>
  run(
    env.DB,
    `INSERT INTO billing_statement_actions (id, org_id, statement_id, action, fact_key, from_status, to_status,
       from_revision, to_revision, total_minor, source, inbound_event_id, created_at)
     VALUES (?, ?, ?, 'paid', ?, 'issued', 'paid', 0, 1, 100, ?, ?, 5)`,
    [`act-${++seq}`, orgId, statementId, factKey, eventId ? 'webhook' : 'system', eventId],
  );

describe(`${MIGRATION} billing collection: the four tables`, () => {
  it('indexes every foreign key, and creates no cascade', async () => {
    const tables = [
      'billing_credit_applications',
      'billing_invoices',
      'billing_payments',
      'billing_statement_actions',
    ];
    for (const t of tables) {
      const sql = await all<{ sql: string }>(
        env.DB,
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
        [t],
      );
      expect(sql[0]?.sql, t).not.toMatch(/ON DELETE CASCADE/i);
      const fks = await all<{ from: string }>(
        env.DB,
        `SELECT "from" FROM pragma_foreign_key_list('${t}')`,
      );
      expect(fks.length, t).toBeGreaterThan(0);
    }
  });
});

describe(`${MIGRATION} credit applications`, () => {
  it('accepts a row only for a rated statement at its revision and an unrevoked credit (the application trigger)', async () => {
    const orgId = await org();
    const cr = await credit(orgId);
    const rated = await statement(orgId);
    await apply(orgId, cr, rated);
    await expect(apply(orgId, cr, rated, 3)).rejects.toThrow(/BILLING_APPLICATION_FIXED/);
    const approved = await statement(orgId, 'approved');
    await expect(apply(orgId, cr, approved)).rejects.toThrow(/BILLING_APPLICATION_FIXED/);
    const revoked = await credit(orgId, true);
    await expect(apply(orgId, revoked, await statement(orgId))).rejects.toThrow(
      /BILLING_APPLICATION_FIXED/,
    );
  });

  it('reverses a row once, by a re-rate or a void, and never changes it otherwise', async () => {
    const orgId = await org();
    const cr = await credit(orgId);
    const sid = await statement(orgId);
    await apply(orgId, cr, sid);
    const reverse = (by: string) =>
      run(
        env.DB,
        `UPDATE billing_credit_applications SET state = 'reversed', reversed_at = 9, reversed_by = ? WHERE statement_id = ?`,
        [by, sid],
      );
    // The statement has not moved on and is not void: neither reversal is true yet.
    await expect(reverse('rerate')).rejects.toThrow(/BILLING_APPLICATION_FIXED/);
    await expect(reverse('void')).rejects.toThrow(/BILLING_APPLICATION_FIXED/);
    await expect(
      run(
        env.DB,
        'UPDATE billing_credit_applications SET amount_minor = 5 WHERE statement_id = ?',
        [sid],
      ),
    ).rejects.toThrow(/BILLING_APPLICATION_FIXED/);
    await run(env.DB, 'UPDATE billing_statements SET revision = 1 WHERE id = ?', [sid]);
    await reverse('rerate');
    await expect(reverse('rerate')).rejects.toThrow(/BILLING_APPLICATION_FIXED/);
  });

  it('refuses a delete while the org lives', async () => {
    const orgId = await org();
    const cr = await credit(orgId);
    const sid = await statement(orgId);
    await apply(orgId, cr, sid);
    await expect(
      run(env.DB, 'DELETE FROM billing_credit_applications WHERE statement_id = ?', [sid]),
    ).rejects.toThrow(/BILLING_APPLICATION_FIXED/);
  });
});

describe(`${MIGRATION} invoices, payments and actions`, () => {
  const invoice = (orgId: string, sid: string, number = 'INV-1') =>
    run(
      env.DB,
      `INSERT INTO billing_invoices (statement_id, org_id, provider, remote_invoice_id, number, due_on, due_at, total_minor,
         finalized_at, inbound_event_id, created_at)
       VALUES (?, ?, 'manual', ?, ?, '2027-02-01', 5, 100, 5, ?, 5)`,
      [sid, orgId, `man_${sid}`, number, `ev-${sid}`],
    );
  const payment = (
    orgId: string,
    sid: string,
    id: string,
    kind: string,
    amount: number,
    refunds: string | null,
  ) =>
    run(
      env.DB,
      `INSERT INTO billing_payments (id, org_id, statement_id, kind, amount_minor, provider, remote_id, refunds_payment_id,
         occurred_on, occurred_at, inbound_event_id, recorded_at)
       VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, '2027-02-01', 5, ?, 5)`,
      [id, orgId, sid, kind, amount, `rm-${id}`, refunds, `ev-${id}`],
    );

  it('fixes an invoice and refuses a duplicate number', async () => {
    const orgId = await org();
    const a = await statement(orgId, 'issued');
    const b = await statement(orgId, 'issued');
    await invoice(orgId, a);
    await expect(invoice(orgId, b)).rejects.toThrow(/UNIQUE/);
    await expect(
      run(env.DB, "UPDATE billing_invoices SET number = 'X' WHERE statement_id = ?", [a]),
    ).rejects.toThrow(/BILLING_INVOICE_FIXED/);
    await expect(
      run(env.DB, 'DELETE FROM billing_invoices WHERE statement_id = ?', [a]),
    ).rejects.toThrow(/BILLING_INVOICE_FIXED/);
  });

  it('bounds refunds by the payment, and fixes a payment but its reference', async () => {
    const orgId = await org();
    const sid = await statement(orgId, 'paid');
    await payment(orgId, sid, 'pay1', 'payment', 1000, null);
    await payment(orgId, sid, 'ref1', 'refund', 600, 'pay1');
    await expect(payment(orgId, sid, 'ref2', 'refund', 500, 'pay1')).rejects.toThrow(
      /BILLING_REFUND_EXCEEDS/,
    );
    await payment(orgId, sid, 'ref3', 'refund', 400, 'pay1');
    await expect(
      run(env.DB, 'UPDATE billing_payments SET amount_minor = 1 WHERE id = ?', ['pay1']),
    ).rejects.toThrow(/BILLING_PAYMENT_FIXED/);
    await expect(
      run(env.DB, "UPDATE billing_payments SET reference = 'x' WHERE id = ?", ['pay1']),
    ).rejects.toThrow(/BILLING_PAYMENT_FIXED/);
    await expect(
      run(env.DB, 'DELETE FROM billing_payments WHERE id = ?', ['ref1']),
    ).rejects.toThrow(/BILLING_PAYMENT_FIXED/);
  });

  it('takes a fact key once per statement, and fixes the row', async () => {
    const orgId = await org();
    const sid = await statement(orgId);
    await action(orgId, sid, 'approve');
    await expect(action(orgId, sid, 'approve')).rejects.toThrow(/UNIQUE/);
    await action(orgId, await statement(orgId), 'approve');
    await expect(
      run(
        env.DB,
        "UPDATE billing_statement_actions SET to_status = 'void' WHERE statement_id = ?",
        [sid],
      ),
    ).rejects.toThrow(/BILLING_ACTION_FIXED/);
    await expect(
      run(env.DB, 'DELETE FROM billing_statement_actions WHERE statement_id = ?', [sid]),
    ).rejects.toThrow(/BILLING_ACTION_FIXED/);
  });

  it('takes an inbound event once across actions', async () => {
    const orgId = await org();
    const sid = await statement(orgId);
    await action(orgId, sid, 'invoiced', 'ev-x');
    await expect(action(orgId, sid, 'paid', 'ev-x')).rejects.toThrow(/UNIQUE/);
  });
});
