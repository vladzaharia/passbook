import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import {
  actionsOf,
  codeOf,
  countOf,
  dbOf,
  detail,
  type Issued,
  issued,
  pay,
  today,
} from './statement-collect-test-fixtures.ts';
import { type Kit, kit, post, sUrl } from './statement-test-fixtures.ts';

let k: Kit;
beforeAll(async () => {
  k = await kit();
}, 30_000);

const outcome = async (rs: Response[]) =>
  Promise.all(rs.map(async (r) => [r.status, r.ok ? '' : await codeOf(r)] as const));

describe('concurrent collection actions', () => {
  it('lets one of two actions on a revision win, and the loser writes nothing', async () => {
    const s = await issued(k);
    const before = (await actionsOf(k, s.sid)).length;
    const rs = await Promise.all([
      pay(k, s, {}, 'race-a'),
      post(k, sUrl(s.sid, '/write-off'), s.admin, {
        revision: s.revision,
        reason: 'small_balance',
      }),
    ]);
    const out = await outcome(rs);
    expect(out.filter(([st]) => st === 200)).toHaveLength(1);
    expect(out.filter(([st, c]) => st === 409 && c === 'STATEMENT_CONFLICT')).toHaveLength(1);
    expect((await actionsOf(k, s.sid)).length).toBe(before + 1);
    const events = await first<{ n: number }>(
      dbOf(k),
      "SELECT COUNT(*) AS n FROM billing_inbound_events WHERE source = 'admin' AND org_id = ? AND type IN ('invoice.paid', 'invoice.uncollectible')",
      [s.orgId],
    );
    expect(events?.n).toBe(1);
  });

  it('refuses one of two refunds that together pass the payment', async () => {
    const s = await issued(k);
    expect((await pay(k, s)).status).toBe(200);
    const d = await detail(k, s.sid, s.admin);
    const payment = d.payments.find((p) => p.kind === 'payment');
    const refund = () =>
      post(k, sUrl(s.sid, '/refund'), s.admin, {
        paymentId: payment?.id,
        amountMinor: Math.ceil(s.total * 0.6),
        refundedOn: today(k),
        reason: 'customer_request',
      });
    const out = await outcome(await Promise.all([refund(), refund()]));
    expect(out.filter(([st]) => st === 200)).toHaveLength(1);
    expect(
      out.filter(([, c]) => c === 'REFUND_EXCEEDS_PAYMENT' || c === 'STATEMENT_CONFLICT'),
    ).toHaveLength(1);
    expect(
      (await detail(k, s.sid, s.admin)).payments.filter((p) => p.kind === 'refund'),
    ).toHaveLength(1);
  });

  it('records one payment for two mark-paids with different keys', async () => {
    const s: Issued = await issued(k);
    const out = await outcome(await Promise.all([pay(k, s, {}, 'k1'), pay(k, s, {}, 'k2')]));
    expect(out.filter(([st]) => st === 200)).toHaveLength(1);
    expect(out.filter(([st, c]) => st === 409 && c === 'STATEMENT_CONFLICT')).toHaveLength(1);
    expect(await countOf(k, 'billing_payments', s.sid)).toBe(1);
  });
});
