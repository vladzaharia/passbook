import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deliver,
  type EffectsKit,
  effectsKit,
  eventRow,
  land,
  paymentsOf,
  statementOf,
  tpEvent,
  tpIssued,
} from './inbound-effects-test-fixtures.ts';
import { applyInboundEvent } from './jobs-inbound.ts';
import { actionsOf, countOf, pay, refOf } from './statement-collect-test-fixtures.ts';
import { post, sUrl } from './statement-test-fixtures.ts';

let e: EffectsKit;
beforeAll(async () => {
  e = await effectsKit();
}, 30_000);
afterAll(() => e.restore());

describe('provider events on a statement (through the test provider)', () => {
  it('finalized writes the invoice once, and a replay writes nothing', async () => {
    const s = await tpIssued(e);
    const ev = tpEvent(e, s, 'invoice.finalized', {
      remoteInvoiceId: s.invoice,
      statementId: s.sid,
      number: `INV-${s.sid}`,
      dueAt: e.k.rk.kit.clock.now() + 86_400_000,
      totalMinor: s.total,
    });
    const out = await land(e, ev);
    expect(out).toMatchObject({ state: 'applied' });
    expect(await countOf(e.k, 'billing_invoices', s.sid)).toBe(1);
    expect(await refOf(e.k, s.sid)).toEqual({ remote_status: 'open', status_rank: 10 });
    expect((await actionsOf(e.k, s.sid)).map((a) => [a.action, a.source])).toContainEqual([
      'invoiced',
      'webhook',
    ]);
    const before = await actionsOf(e.k, s.sid);
    expect(await applyInboundEvent(e.ctx, out.id)).toBe('applied');
    expect(await applyInboundEvent(e.ctx, out.id, { force: true })).toBe('applied');
    expect(await actionsOf(e.k, s.sid)).toEqual(before);
    expect(await countOf(e.k, 'billing_invoices', s.sid)).toBe(1);
  });

  it('paid settles the statement once; a twin event is stale and writes nothing', async () => {
    const s = await tpIssued(e);
    const paid = (paymentId: string) =>
      tpEvent(e, s, 'invoice.paid', {
        remoteInvoiceId: s.invoice,
        paidMinor: s.total,
        paidAt: e.k.rk.kit.clock.now(),
        remotePaymentId: paymentId,
      });
    expect(await land(e, paid('pay_a'))).toMatchObject({ state: 'applied' });
    expect(await statementOf(e, s.sid)).toEqual({ status: 'paid', revision: s.revision + 1 });
    expect((await paymentsOf(e, s.sid)).map((p) => [p.kind, p.amount_minor, p.remote_id])).toEqual([
      ['payment', s.total, 'pay_a'],
    ]);
    expect(await refOf(e.k, s.sid)).toEqual({ remote_status: 'paid', status_rank: 30 });
    const twin = await land(e, paid('pay_b'));
    expect(twin.state).toBe('stale');
    expect(await paymentsOf(e, s.sid)).toHaveLength(1);
    expect((await statementOf(e, s.sid))?.revision).toBe(s.revision + 1);
  });

  it('a payment of another amount is a conflict: the mirror moves, the statement does not', async () => {
    const s = await tpIssued(e);
    const out = await land(
      e,
      tpEvent(e, s, 'invoice.paid', {
        remoteInvoiceId: s.invoice,
        paidMinor: s.total - 1,
        paidAt: e.k.rk.kit.clock.now(),
        remotePaymentId: 'pay_short',
      }),
    );
    expect(out).toMatchObject({ state: 'conflict', outcome_code: 'PAYMENT_AMOUNT_MISMATCH' });
    expect(await statementOf(e, s.sid)).toEqual({ status: 'issued', revision: s.revision });
    expect(await paymentsOf(e, s.sid)).toHaveLength(0);
    expect(await refOf(e.k, s.sid)).toEqual({ remote_status: 'paid', status_rank: 30 });
  });

  it('failed applies once per failure, and an uncollectible writes the statement off', async () => {
    const s = await tpIssued(e);
    const failed = (at: number) =>
      tpEvent(
        e,
        s,
        'invoice.payment_failed',
        { remoteInvoiceId: s.invoice, reason: 'declined' },
        { occurredAt: at },
      );
    const t = e.k.rk.kit.clock.now();
    expect(await land(e, failed(t))).toMatchObject({ state: 'applied' });
    expect(await land(e, failed(t))).toMatchObject({
      state: 'stale',
      outcome_code: 'BILLING_EFFECT_TAKEN',
    });
    expect(await land(e, failed(t + 1))).toMatchObject({ state: 'applied' });
    expect((await paymentsOf(e, s.sid)).map((p) => p.kind)).toEqual(['failure', 'failure']);
    const off = await land(
      e,
      tpEvent(e, s, 'invoice.uncollectible', { remoteInvoiceId: s.invoice }),
    );
    expect(off).toMatchObject({ state: 'applied' });
    expect(await statementOf(e, s.sid)).toEqual({
      status: 'uncollectible',
      revision: s.revision + 1,
    });
    expect((await paymentsOf(e, s.sid)).map((p) => p.kind)).toContain('write_off');
  });

  it('refunded writes the refund once on a paid statement', async () => {
    const s = await tpIssued(e);
    const t = e.k.rk.kit.clock.now();
    await land(
      e,
      tpEvent(e, s, 'invoice.paid', {
        remoteInvoiceId: s.invoice,
        paidMinor: s.total,
        paidAt: t,
        remotePaymentId: 'pay_r',
      }),
    );
    const refund = () =>
      tpEvent(e, s, 'payment.refunded', {
        remotePaymentId: 'pay_r',
        remoteRefundId: 're_1',
        amountMinor: 100,
        refundedAt: t,
      });
    expect(await land(e, refund())).toMatchObject({ state: 'applied' });
    expect(await land(e, refund())).toMatchObject({
      state: 'stale',
      outcome_code: 'BILLING_EFFECT_TAKEN',
    });
    const rows = await paymentsOf(e, s.sid);
    expect(rows.filter((p) => p.kind === 'refund')).toMatchObject([
      { amount_minor: 100, remote_id: 're_1' },
    ]);
    expect(await statementOf(e, s.sid)).toEqual({ status: 'paid', revision: s.revision + 1 });
  });

  it('paid on a statement PassBook voided is a conflict and writes nothing', async () => {
    const s = await tpIssued(e);
    const v = await post(e.k, sUrl(s.sid, '/void'), s.admin, {
      revision: s.revision,
      reason: 'duplicate',
    });
    expect(v.status).toBe(200);
    const after = await statementOf(e, s.sid);
    const actions = await actionsOf(e.k, s.sid);
    const out = await land(
      e,
      tpEvent(e, s, 'invoice.paid', {
        remoteInvoiceId: s.invoice,
        paidMinor: s.total,
        paidAt: e.k.rk.kit.clock.now(),
        remotePaymentId: 'pay_void',
      }),
    );
    expect(out).toMatchObject({ state: 'conflict', outcome_code: 'BILLING_INBOUND_CONFLICT' });
    expect(await statementOf(e, s.sid)).toEqual(after);
    expect(await paymentsOf(e, s.sid)).toHaveLength(0);
    expect(await actionsOf(e.k, s.sid)).toEqual(actions);
  });

  it('a remote void of an issued statement writes the mirror and the action row only', async () => {
    const s = await tpIssued(e);
    const out = await land(e, tpEvent(e, s, 'invoice.voided', { remoteInvoiceId: s.invoice }));
    expect(out).toMatchObject({ state: 'applied' });
    expect(await refOf(e.k, s.sid)).toEqual({ remote_status: 'void', status_rank: 30 });
    expect(await statementOf(e, s.sid)).toEqual({ status: 'issued', revision: s.revision });
    expect(
      (await actionsOf(e.k, s.sid)).map((a) => [a.action, a.source, a.fact_key]),
    ).toContainEqual(['remote_voided', 'webhook', 'remote_voided']);
    expect(await paymentsOf(e, s.sid)).toHaveLength(0);
    expect(await countOf(e.k, 'billing_invoices', s.sid)).toBe(0);
    expect((await eventRow(e, out.id))?.state).toBe('applied');
  });
});

describe('admin mark-paid racing a webhook paid', () => {
  it('one wins and the other writes nothing', async () => {
    const s = await tpIssued(e);
    const ev = tpEvent(e, s, 'invoice.paid', {
      remoteInvoiceId: s.invoice,
      paidMinor: s.total,
      paidAt: e.k.rk.kit.clock.now(),
      remotePaymentId: 'pay_race',
    });
    const id = await deliver(e, ev);
    const [admin] = await Promise.all([pay(e.k, s), applyInboundEvent(e.ctx, id)]);
    expect([200, 409]).toContain(admin.status);
    expect(await statementOf(e, s.sid)).toEqual({ status: 'paid', revision: s.revision + 1 });
    expect(await paymentsOf(e, s.sid)).toHaveLength(1);
    expect((await actionsOf(e.k, s.sid)).filter((a) => a.action === 'paid')).toHaveLength(1);
    const row = await eventRow(e, id);
    expect(admin.status === 200 ? row?.state !== 'applied' : row?.state === 'applied').toBe(true);
  });
});
