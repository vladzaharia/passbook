import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import {
  type EffectsKit,
  effectsKit,
  land,
  statementOf,
  tpEvent,
  tpIssued,
} from './inbound-effects-test-fixtures.ts';
import { applyInboundEvent } from './jobs-inbound.ts';
import { dbOf } from './statement-collect-test-fixtures.ts';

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

const rows = (sid: string) =>
  first<{ n: number }>(
    dbOf(e.k),
    'SELECT COUNT(*) AS n FROM billing_invoices WHERE statement_id = ?',
    [sid],
  );

describe('events out of order', () => {
  it('paid then finalized: no row until finalized, then the real number and due date, once', async () => {
    const s = await tpIssued(e);
    const p = await land(e, paid(s));
    expect(p.state).toBe('applied');
    expect(await invoiceOf(s.sid)).toBeNull();
    const at = e.k.rk.kit.clock.now() - 1000;
    const late = await land(e, finalized(s, at));
    expect(late.state).toBe('stale');
    const row = await invoiceOf(s.sid);
    expect(row).toMatchObject({
      number: `INV-${s.sid}`,
      due_at: at + 86_400_000,
      total_minor: s.total,
    });
    expect((await rows(s.sid))?.n).toBe(1);
    const again = await land(e, finalized(s, at + 5, `INV-OTHER-${s.sid}`));
    expect(again.state).toBe('stale');
    for (const id of [p.id, late.id]) {
      expect(await applyInboundEvent(e.ctx, id, { force: true })).toBeTruthy();
    }
    expect(await invoiceOf(s.sid)).toEqual(row);
    expect((await statementOf(e, s.sid))?.status).toBe('paid');
  });

  it('failed then finalized: the due date comes from the finalized, and replays change nothing', async () => {
    const s = await tpIssued(e);
    const f = await land(e, failed(s));
    expect(f.state).toBe('applied');
    expect(await invoiceOf(s.sid)).toBeNull();
    const at = e.k.rk.kit.clock.now() - 1000;
    const late = await land(e, finalized(s, at));
    expect(late.state).toBe('stale');
    const row = await invoiceOf(s.sid);
    expect(row).toMatchObject({ due_at: at + 86_400_000 });
    expect(row?.due_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await applyInboundEvent(e.ctx, f.id, { force: true })).toBe('applied');
    expect(await applyInboundEvent(e.ctx, late.id, { force: true })).toBeTruthy();
    expect(await invoiceOf(s.sid)).toEqual(row);
  });

  it('paid with no finalized: no invoice row and no error', async () => {
    const s = await tpIssued(e);
    const p = await land(e, paid(s));
    expect(p.state).toBe('applied');
    expect(await invoiceOf(s.sid)).toBeNull();
    expect((await statementOf(e, s.sid))?.status).toBe('paid');
  });
});
