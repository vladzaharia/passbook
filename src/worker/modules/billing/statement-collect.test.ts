import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withProviderDefinitions } from '../../billing/registry.testing.ts';
import { testProvider } from '../../billing/test-provider.testing.ts';
import { first, run } from '../../platform/db.ts';
import { dayOf } from './statement-collect-dates.ts';
import {
  actionsOf,
  codeOf,
  countOf,
  dbOf,
  detail,
  type Issued,
  issued,
  pay,
  refOf,
  today,
} from './statement-collect-test-fixtures.ts';
import { type Kit, kit, post, sUrl, ZONE } from './statement-test-fixtures.ts';

let k: Kit;
beforeAll(async () => {
  k = await kit();
}, 30_000);

const invoice = (s: Issued, number: string, over: Record<string, unknown> = {}) =>
  post(k, sUrl(s.sid, '/mark-invoiced'), s.admin, {
    revision: s.revision,
    number,
    dueDate: dayOf(k.rk.kit.clock.now() + 14 * 86_400_000, ZONE),
    ...over,
  });
const refund = (
  s: Issued,
  paymentId: string,
  amountMinor: number,
  over: Record<string, unknown> = {},
) =>
  post(k, sUrl(s.sid, '/refund'), s.admin, {
    paymentId,
    amountMinor,
    refundedOn: today(k),
    reason: 'customer_request',
    ...over,
  });
const writeOff = (s: Issued, revision = s.revision) =>
  post(k, sUrl(s.sid, '/write-off'), s.admin, { revision, reason: 'small_balance' });

describe('manual collection path', () => {
  it('invoices, takes payment, refunds in parts, then refuses a refund past the payment', async () => {
    const s = await issued(k);
    const inv = await invoice(s, 'INV-0042');
    expect(inv.status).toBe(200);
    const d1 = (await inv.json()) as Awaited<ReturnType<typeof detail>>;
    expect(d1).toMatchObject({ status: 'issued', revision: s.revision });
    expect(d1.invoice?.number).toBe('INV-0042');
    expect(await refOf(k, s.sid)).toEqual({ remote_status: 'open', status_rank: 10 });

    const paid = await pay(k, s, { reference: 'wire 77' });
    expect(paid.status).toBe(200);
    const d2 = (await paid.json()) as Awaited<ReturnType<typeof detail>>;
    expect(d2).toMatchObject({ status: 'paid', revision: s.revision + 1 });
    const payment = d2.payments.find((p) => p.kind === 'payment');
    expect(payment).toMatchObject({ amountMinor: s.total, reference: 'wire 77' });
    expect(await refOf(k, s.sid)).toEqual({ remote_status: 'paid', status_rank: 30 });
    const settled = await first<{ settled_at: number | null }>(
      dbOf(k),
      'SELECT settled_at FROM billing_statements WHERE id = ?',
      [s.sid],
    );
    expect(settled?.settled_at).not.toBeNull();

    const part = Math.floor(s.total / 3);
    const r1 = await refund(s, payment?.id ?? '', part);
    expect(r1.status).toBe(200);
    expect(await refund(s, payment?.id ?? '', part, { refundedOn: today(k) })).toHaveProperty(
      'status',
      200,
    );
    const over = await refund(s, payment?.id ?? '', s.total - 2 * part + 1);
    expect([over.status, await codeOf(over)]).toEqual([409, 'REFUND_EXCEEDS_PAYMENT']);
    const rest = await refund(s, payment?.id ?? '', s.total - 2 * part);
    expect(rest.status).toBe(200);
    const final = await detail(k, s.sid, s.admin);
    expect(final.payments.filter((p) => p.kind === 'refund')).toHaveLength(3);
    expect(final).toMatchObject({ status: 'paid', revision: s.revision + 1 });
    expect((await actionsOf(k, s.sid)).map((a) => a.action)).toEqual([
      'approve',
      'issue',
      'invoiced',
      'paid',
      'refunded',
      'refunded',
      'refunded',
    ]);
  });

  it('records each fact as an applied admin event and audits it without notes or references', async () => {
    const s = await issued(k);
    await pay(k, s, { reference: 'secret-ref' });
    const ev = await first<{ source: string; state: string; type: string; actor_kind: string }>(
      dbOf(k),
      `SELECT source, state, type, actor_kind FROM billing_inbound_events WHERE org_id = ? AND type = 'invoice.paid'`,
      [s.orgId],
    );
    expect(ev).toEqual({
      source: 'admin',
      state: 'applied',
      type: 'invoice.paid',
      actor_kind: 'user',
    });
    const audit = await first<{ detail: string }>(
      dbOf(k),
      "SELECT detail FROM audit_log WHERE action = 'billing.statement_mark_paid' AND target_id = ?",
      [s.sid],
    );
    expect(audit?.detail).not.toContain('secret-ref');
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({
      fromStatus: 'issued',
      toStatus: 'paid',
      amountMinor: s.total,
    });
  });

  it('writes a statement off, then takes a late payment', async () => {
    const s = await issued(k);
    const w = await writeOff(s);
    expect(w.status).toBe(200);
    expect(await w.json()).toMatchObject({ status: 'uncollectible', revision: s.revision + 1 });
    expect(await refOf(k, s.sid)).toEqual({ remote_status: 'uncollectible', status_rank: 20 });
    const late = await pay(k, { ...s, revision: s.revision + 1 });
    expect(late.status).toBe(200);
    expect(await late.json()).toMatchObject({ status: 'paid', revision: s.revision + 2 });
    expect(await refOf(k, s.sid)).toEqual({ remote_status: 'paid', status_rank: 30 });
  });

  it('records failures, which repeat, then payment', async () => {
    const s = await issued(k);
    const fail = () =>
      post(k, sUrl(s.sid, '/mark-failed'), s.admin, {
        revision: s.revision,
        reason: 'declined',
        failedOn: today(k),
      });
    expect((await fail()).status).toBe(200);
    expect(await refOf(k, s.sid)).toEqual({ remote_status: 'open', status_rank: 15 });
    expect((await fail()).status).toBe(200);
    expect(
      (await detail(k, s.sid, s.admin)).payments.filter((p) => p.kind === 'failure'),
    ).toHaveLength(2);
    expect((await pay(k, s)).status).toBe(200);
    expect((await detail(k, s.sid, s.admin)).status).toBe('paid');
  });
});

describe('refusals', () => {
  it('refuses a payment before the invoice exists', async () => {
    const s = await issued(k, false);
    const res = await pay(k, s);
    expect([res.status, await codeOf(res)]).toEqual([409, 'INVOICE_NOT_READY']);
    expect(await actionsOf(k, s.sid)).toHaveLength(2);
  });

  it('refuses an amount that is not the total', async () => {
    const s = await issued(k);
    const res = await pay(k, s, { amountMinor: s.total - 1 });
    expect([res.status, await codeOf(res)]).toEqual([409, 'PAYMENT_AMOUNT_MISMATCH']);
    expect(await countOf(k, 'billing_payments', s.sid)).toBe(0);
  });

  it('refuses a number another statement already uses, writing nothing', async () => {
    const a = await issued(k);
    const b = await issued(k);
    a.admin = b.admin;
    expect((await invoice(a, 'INV-DUP')).status).toBe(200);
    const res = await invoice(b, 'INV-DUP');
    expect([res.status, await codeOf(res)]).toEqual([409, 'INVOICE_NUMBER_TAKEN']);
    expect(await countOf(k, 'billing_invoices', b.sid)).toBe(0);
    expect((await actionsOf(k, b.sid)).map((x) => x.action)).toEqual(['approve', 'issue']);
    expect(await refOf(k, b.sid)).toEqual({ remote_status: 'awaiting_admin', status_rank: 0 });
  });

  it('refuses dates outside the range in the statement zone', async () => {
    const s = await issued(k);
    const day = 86_400_000;
    const now = k.rk.kit.clock.now();
    const at = (ms: number) => dayOf(ms, ZONE);
    for (const dueDate of [at(now - 2 * day), at(now + 181 * day), '2028-02-30']) {
      const res = await invoice(s, 'INV-D', { dueDate });
      expect([res.status, await codeOf(res)], dueDate).toEqual([409, 'STATEMENT_DATE_RANGE']);
    }
    expect((await invoice(s, 'INV-D', { dueDate: at(now + 180 * day) })).status).toBe(200);
    for (const paidOn of [at(now + 2 * day), at(now - 401 * day)]) {
      const res = await pay(k, s, { paidOn });
      expect([res.status, await codeOf(res)], paidOn).toEqual([409, 'STATEMENT_DATE_RANGE']);
    }
    const res = await pay(k, s, { paidOn: at(now - 3 * day) });
    expect(res.status).toBe(200);
    const early = await refund(s, (await detail(k, s.sid, s.admin)).payments[0]?.id ?? '', 100, {
      refundedOn: at(now - 5 * day),
    });
    expect(early.status).toBe(409);
    const body = (await early.json()) as { code: string; detail?: string; message?: string };
    expect(body.code).toBe('STATEMENT_DATE_RANGE');
    expect(body.detail ?? body.message).toMatch(
      /^Choose a date between [A-Z][a-z]{2} \d+ and [A-Z][a-z]{2} \d+\.$/,
    );
  });

  it('refuses a stale revision, a repeat, the wrong status and an unknown payment', async () => {
    const s = await issued(k);
    const stale = await pay(k, { ...s, revision: s.revision - 1 });
    expect([stale.status, await codeOf(stale)]).toEqual([409, 'STATEMENT_CONFLICT']);
    const early = await refund(s, 'nope', 100);
    expect([early.status, await codeOf(early)]).toEqual([409, 'STATEMENT_NOT_ACTIONABLE']);
    expect((await invoice(s, 'INV-R')).status).toBe(200);
    const again = await invoice(s, 'INV-R2');
    expect([again.status, await codeOf(again)]).toEqual([409, 'STATEMENT_NOT_ACTIONABLE']);
    await pay(k, s);
    const done = await writeOff(s, s.revision + 1);
    expect([done.status, await codeOf(done)]).toEqual([409, 'STATEMENT_NOT_ACTIONABLE']);
    expect((await refund(s, 'nope', 100)).status).toBe(404);
  });

  it('leaves provider-collected invoices to the provider', async () => {
    const s = await issued(k);
    const base = testProvider('remote-test', { calls: [] });
    const restore = withProviderDefinitions([
      { ...base, capabilities: { ...base.capabilities, remoteState: true } },
    ]);
    await run(dbOf(k), "UPDATE billing_accounts SET provider = 'remote-test' WHERE org_id = ?", [
      s.orgId,
    ]);
    try {
      const res = await pay(k, s);
      expect([res.status, await codeOf(res)]).toEqual([409, 'PROVIDER_REMOTE_STATE']);
    } finally {
      restore();
      await run(dbOf(k), "UPDATE billing_accounts SET provider = 'manual' WHERE org_id = ?", [
        s.orgId,
      ]);
    }
  });

  it('replays an Idempotency-Key without a second payment', async () => {
    const s = await issued(k);
    const a = await pay(k, s, {}, 'same-pay');
    const b = await pay(k, s, {}, 'same-pay');
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await countOf(k, 'billing_payments', s.sid)).toBe(1);
  });
});

afterAll(() => undefined);
