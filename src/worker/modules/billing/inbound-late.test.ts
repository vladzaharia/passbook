import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import {
  type EffectsKit,
  effectsKit,
  land,
  statementOf,
  tpEvent,
  tpIssued,
} from './inbound-effects-test-fixtures.ts';
import { applyInboundEvent } from './jobs-inbound.ts';
import { actionsOf, dbOf } from './statement-collect-test-fixtures.ts';

let e: EffectsKit;
beforeAll(async () => {
  e = await effectsKit();
}, 30_000);
afterAll(() => e.restore());

const invoiceOf = (sid: string) =>
  first<{ number: string; due_at: number; due_on: string; total_minor: number }>(
    dbOf(e.k),
    'SELECT number, due_at, due_on, total_minor FROM billing_invoices WHERE statement_id = ?',
    [sid],
  );

type S = Awaited<ReturnType<typeof tpIssued>>;
const finalized = (s: S, occurredAt: number, number = `INV-${s.sid}`) =>
  tpEvent(
    e,
    s,
    'invoice.finalized',
    {
      remoteInvoiceId: s.invoice,
      statementId: s.sid,
      number,
      dueAt: occurredAt + 86_400_000,
      totalMinor: s.total,
    },
    { occurredAt },
  );
const paid = (s: S) =>
  tpEvent(e, s, 'invoice.paid', {
    remoteInvoiceId: s.invoice,
    paidMinor: s.total,
    paidAt: e.k.rk.kit.clock.now(),
    remotePaymentId: `pay_${s.sid}`,
  });
const failed = (s: S) =>
  tpEvent(e, s, 'invoice.payment_failed', { remoteInvoiceId: s.invoice, reason: 'declined' });

describe('events out of order', () => {
  it('paid then finalized: the paid statement has its invoice row, and replays change nothing', async () => {
    const s = await tpIssued(e);
    const p = await land(e, paid(s));
    expect(p.state).toBe('applied');
    expect(await invoiceOf(s.sid)).toMatchObject({ total_minor: s.total });
    const first1 = await invoiceOf(s.sid);
    const late = await land(e, finalized(s, e.k.rk.kit.clock.now() - 1000));
    expect(late.state).toBe('stale');
    expect(await invoiceOf(s.sid)).toEqual(first1);
    for (const id of [p.id, late.id]) {
      expect(await applyInboundEvent(e.ctx, id, { force: true })).toBeTruthy();
    }
    expect(await invoiceOf(s.sid)).toEqual(first1);
    expect((await statementOf(e, s.sid))?.status).toBe('paid');
  });

  it('failed then finalized: the failure sets a due date, and the late finalized adds nothing', async () => {
    const s = await tpIssued(e);
    const f = await land(e, failed(s));
    expect(f.state).toBe('applied');
    const row = await invoiceOf(s.sid);
    expect(row?.due_at).toBeGreaterThan(0);
    expect(row?.due_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const late = await land(e, finalized(s, e.k.rk.kit.clock.now() - 1000));
    expect(late.state).toBe('stale');
    expect(await invoiceOf(s.sid)).toEqual(row);
    expect(await applyInboundEvent(e.ctx, f.id, { force: true })).toBe('applied');
    expect(await invoiceOf(s.sid)).toEqual(row);
  });

  it('a finalized behind a statement with no invoice row writes the row only', async () => {
    const s = await tpIssued(e);
    // The paid event's mirror lands while its invoice row is absent (the row came from an older build).
    await run(
      dbOf(e.k),
      `UPDATE billing_provider_refs SET status_rank = 15, remote_status = 'open' WHERE local_id = ? AND entity = 'invoice'`,
      [s.sid],
    );
    const before = await actionsOf(e.k, s.sid);
    const late = await land(e, finalized(s, e.k.rk.kit.clock.now() - 1000));
    expect(late.state).toBe('stale');
    expect((await invoiceOf(s.sid))?.number).toBe(`INV-${s.sid}`);
    expect(await actionsOf(e.k, s.sid)).toEqual(before);
    expect(await statementOf(e, s.sid)).toEqual({ status: 'issued', revision: s.revision });
    expect(await applyInboundEvent(e.ctx, late.id, { force: true })).toBe('stale');
  });
});
