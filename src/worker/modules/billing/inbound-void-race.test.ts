import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { planInvoiceEvent } from './inbound-effects.ts';
import {
  deliver,
  type EffectsKit,
  effectsKit,
  eventRow,
  tpEvent,
  tpIssued,
} from './inbound-effects-test-fixtures.ts';
import { claimInbound, finishInbound, getInbound } from './repo-inbound.ts';
import { statementRow } from './repo-statements.ts';
import { dbOf } from './statement-collect-test-fixtures.ts';
import { post, sUrl } from './statement-test-fixtures.ts';

let e: EffectsKit;
beforeAll(async () => {
  e = await effectsKit();
}, 30_000);
afterAll(() => e.restore());

describe('a void landing between decide and finish', () => {
  it('ends the paid event as a conflict, with no payment', async () => {
    const s = await tpIssued(e);
    const ev = tpEvent(e, s, 'invoice.paid', {
      remoteInvoiceId: s.invoice,
      paidMinor: s.total,
      paidAt: e.k.rk.kit.clock.now(),
      remotePaymentId: 'pay_void_race',
    });
    const eid = await deliver(e, ev);
    const row = await getInbound(dbOf(e.k), eid);
    if (!row) throw new Error('missing');
    expect(await claimInbound(e.ctx, row, 'tok', e.k.rk.kit.clock.now())).toBe(true);
    const claimed = { ...row, state: 'applying', attempts: 1 };
    const st = await statementRow(dbOf(e.k), s.orgId, s.sid);
    if (!st) throw new Error('no statement');
    const p = planInvoiceEvent(e.ctx, claimed, st);
    if (!('plan' in p)) throw new Error('no plan');
    const v = await post(e.k, sUrl(s.sid, '/void'), s.admin, {
      revision: s.revision,
      reason: 'duplicate',
    });
    expect(v.status).toBe(200);
    const out = await finishInbound(
      e.ctx,
      claimed,
      'tok',
      { state: 'applied', code: null },
      s.orgId,
      null,
      e.k.rk.kit.clock.now(),
      p.plan,
    );
    expect(out).toBe('conflict');
    expect(await eventRow(e, eid)).toMatchObject({
      state: 'conflict',
      outcome_code: 'BILLING_INBOUND_CONFLICT',
    });
    expect(
      await all(dbOf(e.k), 'SELECT id FROM billing_payments WHERE statement_id = ?', [s.sid]),
    ).toHaveLength(0);
  });
});
