import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProviderConflict } from '../../billing/errors.ts';
import type {
  BillingProvider,
  ProviderCall,
  RemoteInvoice,
  StatementSubmission,
} from '../../billing/provider.ts';
import { withProviderDefinitions } from '../../billing/registry.testing.ts';
import { testProvider } from '../../billing/test-provider.testing.ts';
import { all, first, run } from '../../platform/db.ts';
import {
  type HooksKit,
  hooksKit,
  PROVIDER,
  seedOutbox,
  stateOf,
} from './billing-hooks-test-fixtures.ts';
import { handleBillingOutbox } from './jobs-outbox.ts';

interface Script {
  submitted: StatementSubmission[];
  submit?: (c: ProviderCall, i: StatementSubmission) => Promise<RemoteInvoice>;
  finalize?: (c: ProviderCall) => Promise<RemoteInvoice>;
  voided: string[];
  calls: string[];
}

const script: Script = { submitted: [], voided: [], calls: [] };
let k: HooksKit;
let restore: () => void;

const invoice = (statementId: string, over: Partial<RemoteInvoice> = {}): RemoteInvoice => ({
  remoteInvoiceId: `inv_${statementId}`,
  statementId,
  status: 'draft',
  number: null,
  totalMinor: 0,
  paidMinor: 0,
  dueAt: null,
  hostedUrl: null,
  ...over,
});

beforeAll(async () => {
  k = await hooksKit();
  k.restore();
  const base = testProvider(PROVIDER, { calls: script.calls }).create({} as never);
  const provider: BillingProvider = {
    ...base,
    submitStatement: async (c, input) => {
      script.calls.push(`submit:${c.idempotencyKey}`);
      script.submitted.push(input);
      return script.submit
        ? script.submit(c, input)
        : invoice(input.statementId, { totalMinor: input.totalMinor });
    },
    finalizeInvoice: async (c, input) => {
      script.calls.push(`finalize:${c.idempotencyKey}`);
      return script.finalize
        ? script.finalize(c)
        : invoice(input.statementId, { status: 'awaiting_admin', totalMinor: 0 });
    },
    voidInvoice: async (c, input) => {
      script.calls.push(`void:${c.idempotencyKey}`);
      script.voided.push(input.statementId);
      return invoice(input.statementId, { status: 'void' });
    },
  };
  restore = withProviderDefinitions([
    { id: PROVIDER, capabilities: provider.capabilities, create: () => provider },
  ]);
}, 30_000);

afterAll(() => restore());

const db = () => k.ctx.env.DB;
const clock = () => k.rk.kit.clock;
const run1 = (orgId: string) => handleBillingOutbox({ kind: 'billing.outbox', orgId }, k.ctx);

function reset() {
  script.submitted.length = 0;
  script.voided.length = 0;
  script.calls.length = 0;
  delete script.submit;
  delete script.finalize;
}

let seq = 0;

interface Seed {
  total?: number;
  status?: 'issued' | 'paid' | 'void';
  kind?: 'period' | 'final';
  lines?: { kind: string; meter?: string; amount: number }[];
}

/** A Northwind Climbing org with an issued statement of the given lines. */
async function northwind(seed: Seed = {}) {
  const orgId = await k.org();
  await run(db(), "UPDATE orgs SET name = 'Northwind Climbing' WHERE id = ?", [orgId]);
  const id = `stm-nw-${++seq}`;
  const lines = seed.lines ?? [
    { kind: 'plan', amount: 4900 },
    { kind: 'extra', meter: 'emails', amount: 600 },
    { kind: 'credit', amount: -1500 },
    { kind: 'addon_included', amount: 0 },
  ];
  const total = seed.total ?? lines.reduce((s, l) => s + l.amount, 0);
  await run(
    db(),
    `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, period_start_ms, period_end_ms,
       time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash, rater_version,
       evidence_json, rated_at, created_at)
     VALUES (?, ?, ?, '2026-11', 0, 0, 1, 'America/Los_Angeles', 1, ?, 0, ?, ?, 1, '{}', 0, 0)`,
    [id, orgId, seed.kind ?? 'period', total, total, 'd'.repeat(64)],
  );
  let pos = 0;
  for (const l of lines)
    await run(
      db(),
      `INSERT INTO billing_statement_lines (id, statement_id, org_id, statement_revision, position, kind, timing,
         meter, amount_minor, covers_start_ms, covers_end_ms) VALUES (?, ?, ?, 0, ?, ?, 'advance', ?, ?, 0, 1)`,
      [`${id}-l${pos}`, id, orgId, pos++, l.kind, l.meter ?? null, l.amount],
    );
  const status = seed.status ?? 'issued';
  if (status === 'void' || status === 'paid')
    await run(
      db(),
      'UPDATE billing_statements SET status = ?, issued_at = 1, settled_at = 1 WHERE id = ?',
      [status, id],
    );
  else
    await run(db(), "UPDATE billing_statements SET status = 'issued', issued_at = 1 WHERE id = ?", [
      id,
    ]);
  return { orgId, id, total };
}

const seedOp = (orgId: string, id: string, op: string, key: string) =>
  seedOutbox(k, { orgId, op, subject: id, revision: 0, key: `${key}-${id}` });

const invoiceRefOf = (id: string) =>
  first<{ remote_id: string; remote_status: string; status_rank: number; synced_revision: number }>(
    db(),
    "SELECT remote_id, remote_status, status_rank, synced_revision FROM billing_provider_refs WHERE entity = 'invoice' AND local_id = ?",
    [id],
  );

describe('statement.submit and invoice.finalize', () => {
  it('sends the lines that carry money, then finalizes to awaiting_admin at rank 0', async () => {
    reset();
    const { orgId, id } = await northwind();
    const submit = await seedOp(orgId, id, 'statement.submit', 'submit');
    const fin = await seedOp(orgId, id, 'invoice.finalize', 'fin');
    await run1(orgId);
    expect((await stateOf(k, submit)).state).toBe('done');
    expect((await stateOf(k, fin)).state).toBe('done');
    expect(script.submitted[0]?.lines).toEqual([
      { seq: 0, kind: 'plan', description: 'Plan', quantity: 1, amountMinor: 4900 },
      { seq: 1, kind: 'extra', description: 'Extra: emails', quantity: 1, amountMinor: 600 },
      { seq: 2, kind: 'credit', description: 'Credit', quantity: 1, amountMinor: -1500 },
    ]);
    expect(script.submitted[0]?.totalMinor).toBe(4000);
    expect(await invoiceRefOf(id)).toMatchObject({
      remote_id: `inv_${id}`,
      remote_status: 'awaiting_admin',
      status_rank: 0,
    });
  });

  it('writes open at rank 5 for a provider that finalized at once', async () => {
    reset();
    const { orgId, id } = await northwind();
    script.submit = async (_c, i) =>
      invoice(i.statementId, { status: 'open', totalMinor: i.totalMinor });
    await seedOp(orgId, id, 'statement.submit', 'submit');
    await run1(orgId);
    expect(await invoiceRefOf(id)).toMatchObject({ remote_status: 'open', status_rank: 5 });
  });

  it('supersedes a submit once the statement is void, and calls nothing', async () => {
    reset();
    const { orgId, id } = await northwind({ status: 'void' });
    const submit = await seedOp(orgId, id, 'statement.submit', 'submit');
    await run1(orgId);
    expect((await stateOf(k, submit)).state).toBe('superseded');
    expect(script.calls).toEqual([]);
    expect(await invoiceRefOf(id)).toBeNull();
  });

  it('sends nothing for a zero-total statement, which issue ends as paid with no outbox row', async () => {
    reset();
    const { orgId, id } = await northwind({ status: 'paid', lines: [{ kind: 'plan', amount: 0 }] });
    const submit = await seedOp(orgId, id, 'statement.submit', 'submit');
    await run1(orgId);
    expect((await stateOf(k, submit)).state).toBe('superseded');
    expect(script.calls).toEqual([]);
    expect(await invoiceRefOf(id)).toBeNull();
  });

  it('goes dead INVALID when the lines do not add up to the total', async () => {
    reset();
    const { orgId, id } = await northwind({ total: 9999 });
    const submit = await seedOp(orgId, id, 'statement.submit', 'submit');
    await run1(orgId);
    expect(await stateOf(k, submit)).toMatchObject({
      state: 'dead',
      last_error_code: 'BILLING_PROVIDER_REJECTED:INVALID',
    });
    expect(script.calls).toEqual([]);
  });

  it('goes dead as a conflict when the remote total differs', async () => {
    reset();
    const { orgId, id } = await northwind();
    script.submit = async (_c, i) => invoice(i.statementId, { totalMinor: i.totalMinor + 1 });
    const submit = await seedOp(orgId, id, 'statement.submit', 'submit');
    await run1(orgId);
    expect((await stateOf(k, submit)).last_error_code).toBe(new ProviderConflict().code);
    expect(await invoiceRefOf(id)).toBeNull();
  });

  it('syncs the customer inline once, and writes both refs', async () => {
    reset();
    const a = await northwind();
    await seedOp(a.orgId, a.id, 'statement.submit', 'submit');
    await run1(a.orgId);
    // Two statements of one org: the second finds the customer ref and does not sync again.
    const second = `stm-nw-${++seq}`;
    await run(
      db(),
      `INSERT INTO billing_statements (id, org_id, kind, period_key, reissue, period_start_ms, period_end_ms,
         time_zone, catalog_version, subtotal_minor, credits_minor, total_minor, rating_input_hash, rater_version,
         evidence_json, rated_at, created_at)
       VALUES (?, ?, 'one_off', 'oo-1', 0, 0, 1, 'UTC', 1, 0, 0, 0, ?, 1, '{}', 0, 0)`,
      [second, a.orgId, 'e'.repeat(64)],
    );
    await run(db(), "UPDATE billing_statements SET status = 'issued' WHERE id = ?", [second]);
    await seedOp(a.orgId, second, 'statement.submit', 'submit');
    await run1(a.orgId);
    expect(script.calls.filter((c) => c.startsWith('sync:'))).toHaveLength(1);
    const refs = await all<{ entity: string }>(
      db(),
      'SELECT entity FROM billing_provider_refs WHERE org_id = ? ORDER BY entity',
      [a.orgId],
    );
    expect(refs.map((r) => r.entity)).toEqual(['customer', 'invoice', 'invoice']);
  });

  it('issues the final statement of a closed org', async () => {
    reset();
    const { orgId, id } = await northwind({ kind: 'final' });
    await run(db(), "UPDATE orgs SET status = 'deleted' WHERE id = ?", [orgId]);
    const submit = await seedOp(orgId, id, 'statement.submit', 'submit');
    await run1(orgId);
    expect((await stateOf(k, submit)).state).toBe('done');
    expect(await invoiceRefOf(id)).toMatchObject({ remote_status: 'draft', status_rank: 0 });
  });
});

describe('invoice.void', () => {
  it('runs after an in-flight submit of the same statement, then writes void at 30', async () => {
    reset();
    const { orgId, id } = await northwind({ status: 'void' });
    const submit = await seedOp(orgId, id, 'statement.submit', 'submit');
    const voidRow = await seedOp(orgId, id, 'invoice.void', 'void');
    await run(
      db(),
      "UPDATE billing_outbox SET state = 'leased', attempts = 1, lease_token = 'other', lease_until = ? WHERE id = ?",
      [clock().now() + 60_000, submit],
    );
    await run1(orgId);
    expect((await stateOf(k, voidRow)).state).toBe('pending');
    expect(script.voided).toEqual([]);
    // The submit lands (ref written), and the void follows it.
    await run(
      db(),
      `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, remote_status, status_rank,
         created_at, updated_at) VALUES ('ref-v1', ?, ?, 'invoice', ?, 'inv_nw', 'draft', 0, 0, 0)`,
      [orgId, PROVIDER, id],
    );
    await run(
      db(),
      "UPDATE billing_outbox SET state = 'done', finished_at = 1, lease_token = NULL, lease_until = NULL WHERE id = ?",
      [submit],
    );
    await run1(orgId);
    expect((await stateOf(k, voidRow)).state).toBe('done');
    expect(script.voided).toEqual([id]);
    expect(await invoiceRefOf(id)).toMatchObject({ remote_status: 'void', status_rank: 30 });
  });

  it('ends superseded when no invoice was ever sent', async () => {
    reset();
    const { orgId, id } = await northwind({ status: 'void' });
    const voidRow = await seedOp(orgId, id, 'invoice.void', 'void');
    await run1(orgId);
    expect((await stateOf(k, voidRow)).state).toBe('superseded');
    expect(script.voided).toEqual([]);
  });
});

describe('the invoice mirror only moves forward', () => {
  const seedRef = (orgId: string, id: string, status: string, rank: number) =>
    run(
      db(),
      `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, remote_status, status_rank,
         synced_revision, created_at, updated_at) VALUES (?, ?, ?, 'invoice', ?, ?, ?, ?, 0, 0, 0)`,
      [`ref-${id}`, orgId, PROVIDER, id, `inv_${id}`, status, rank],
    );

  it('leaves a ref an applied event moved to rank 10 where it is', async () => {
    reset();
    const { orgId, id } = await northwind();
    await seedRef(orgId, id, 'open', 10);
    const fin = await seedOp(orgId, id, 'invoice.finalize', 'fin');
    await run1(orgId);
    expect((await stateOf(k, fin)).state).toBe('done');
    expect(await invoiceRefOf(id)).toMatchObject({ remote_status: 'open', status_rank: 10 });
  });

  it('moves rank 0 to rank 5 and never back', async () => {
    reset();
    const { orgId, id } = await northwind();
    await seedRef(orgId, id, 'draft', 0);
    script.finalize = async () => invoice(id, { status: 'open' });
    await seedOp(orgId, id, 'invoice.finalize', 'fin');
    await run1(orgId);
    expect(await invoiceRefOf(id)).toMatchObject({ remote_status: 'open', status_rank: 5 });
    script.finalize = async () => invoice(id, { status: 'awaiting_admin' });
    await seedOp(orgId, id, 'invoice.finalize', 'fin2');
    await run1(orgId);
    expect(await invoiceRefOf(id)).toMatchObject({ remote_status: 'open', status_rank: 5 });
  });

  it('lets our own void move a rank 10 mirror to 30, and a paid mirror stays', async () => {
    reset();
    const a = await northwind({ status: 'void' });
    await seedRef(a.orgId, a.id, 'open', 10);
    await seedOp(a.orgId, a.id, 'invoice.void', 'void');
    await run1(a.orgId);
    expect(await invoiceRefOf(a.id)).toMatchObject({ remote_status: 'void', status_rank: 30 });
    const b = await northwind({ status: 'void' });
    await seedRef(b.orgId, b.id, 'paid', 30);
    const voidRow = await seedOp(b.orgId, b.id, 'invoice.void', 'void');
    await run1(b.orgId);
    expect((await stateOf(k, voidRow)).state).toBe('done');
    expect(await invoiceRefOf(b.id)).toMatchObject({ remote_status: 'paid', status_rank: 30 });
  });
});
