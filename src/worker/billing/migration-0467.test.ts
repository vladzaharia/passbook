import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { fixtures, makeOrg } from '../../../test/helpers/index.ts';
import { run } from '../platform/db.ts';

async function org(): Promise<string> {
  return (await makeOrg(fixtures(env as never))).id;
}

async function credit(orgId: string, id: string, revoked = false) {
  await run(
    env.DB,
    `INSERT INTO billing_credits (id, org_id, amount_minor, remaining_minor, reason, note, idempotency_key,
       created_by_kind, created_by, revoked_at, revoked_by, created_at, updated_at)
     VALUES (?, ?, 1000, ?, 'goodwill', 'n', ?, 'user', 'u', ?, ?, 10, 10)`,
    [id, orgId, revoked ? 0 : 1000, `k-${id}`, revoked ? 20 : null, revoked ? 'u' : null],
  );
}

describe('0467 billing provider triggers', () => {
  it('fixes a credit apart from its remaining amount', async () => {
    const orgId = await org();
    await credit(orgId, 'cr1');
    await run(env.DB, 'UPDATE billing_credits SET remaining_minor = 400 WHERE id = ?', ['cr1']);
    await expect(
      run(env.DB, 'UPDATE billing_credits SET amount_minor = 2000 WHERE id = ?', ['cr1']),
    ).rejects.toThrow(/BILLING_CREDIT_FIXED/);
    await credit(orgId, 'cr2', true);
    await expect(
      run(env.DB, 'UPDATE billing_credits SET revoked_at = 30 WHERE id = ?', ['cr2']),
    ).rejects.toThrow(/BILLING_CREDIT_FIXED/);
  });

  it('refuses a revoke that changes the remaining amount in the same update (S1 R3)', async () => {
    const orgId = await org();
    await credit(orgId, 'cr3');
    await expect(
      run(
        env.DB,
        "UPDATE billing_credits SET revoked_at = 30, revoked_by = 'u', remaining_minor = 0 WHERE id = ?",
        ['cr3'],
      ),
    ).rejects.toThrow(/BILLING_CREDIT_FIXED/);
    await run(env.DB, 'UPDATE billing_credits SET remaining_minor = 0 WHERE id = ?', ['cr3']);
    await run(env.DB, "UPDATE billing_credits SET revoked_at = 30, revoked_by = 'u' WHERE id = ?", [
      'cr3',
    ]);
  });

  it('never moves a provider ref backward', async () => {
    const orgId = await org();
    await run(
      env.DB,
      `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, status_rank, created_at, updated_at)
       VALUES ('r1', ?, 'manual', 'invoice', 's1', 'man_inv_s1', 2, 1, 1)`,
      [orgId],
    );
    await run(env.DB, 'UPDATE billing_provider_refs SET status_rank = 3 WHERE id = ?', ['r1']);
    await expect(
      run(env.DB, 'UPDATE billing_provider_refs SET status_rank = 1 WHERE id = ?', ['r1']),
    ).rejects.toThrow(/BILLING_REF_BACKWARD/);
  });

  it('refuses a status change at equal rank on an invoice, not on a customer', async () => {
    const orgId = await org();
    await run(
      env.DB,
      `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, remote_status, status_rank, created_at, updated_at)
       VALUES ('r2', ?, 'manual', 'invoice', 's2', 'man_inv_s2', 'paid', 3, 1, 1),
              ('r3', ?, 'manual', 'customer', ?, 'man_cus', 'open', 0, 1, 1)`,
      [orgId, orgId, orgId],
    );
    await expect(
      run(env.DB, "UPDATE billing_provider_refs SET remote_status = 'void' WHERE id = ?", ['r2']),
    ).rejects.toThrow(/BILLING_REF_BACKWARD/);
    await run(env.DB, "UPDATE billing_provider_refs SET remote_status = 'closed' WHERE id = ?", [
      'r3',
    ]);
  });

  it('freezes a finished outbox row', async () => {
    const orgId = await org();
    await run(
      env.DB,
      `INSERT INTO billing_outbox (id, org_id, provider, op, subject_id, subject_revision, idempotency_key, state, next_at, created_at, updated_at, finished_at)
       VALUES ('o1', ?, 'manual', 'customer.sync', ?, 1, 'cust:abc:r1xx', 'done', 1, 1, 1, 2)`,
      [orgId, orgId],
    );
    await expect(
      run(env.DB, "UPDATE billing_outbox SET last_error_code = 'X' WHERE id = ?", ['o1']),
    ).rejects.toThrow(/BILLING_OUTBOX_FINISHED/);
  });

  it('freezes an applied inbound event', async () => {
    const orgId = await org();
    await run(
      env.DB,
      `INSERT INTO billing_inbound_events (id, provider, source, remote_event_id, type, org_id, remote_customer_id, occurred_at, received_at, event, state, finished_at)
       VALUES ('e1', 'manual', 'poll', 'ev1', 'customer.deleted', ?, 'c', 1, 1, '{}', 'applied', 2)`,
      [orgId],
    );
    await expect(
      run(env.DB, "UPDATE billing_inbound_events SET outcome_code = 'X' WHERE id = ?", ['e1']),
    ).rejects.toThrow(/BILLING_INBOUND_FIXED/);
  });
});
