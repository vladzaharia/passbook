import { beforeAll, describe, expect, it } from 'vitest';
import { codeOf, countOf, issued } from './statement-collect-test-fixtures.ts';
import { fake, type Kit, kit, post, sUrl } from './statement-test-fixtures.ts';

let k: Kit;
beforeAll(async () => {
  k = await kit();
}, 30_000);

describe('collection money routes', () => {
  it('require the money scope for a key, a fresh step-up for a session, and an Idempotency-Key', async () => {
    const s = await issued(k);
    const before = await countOf(k, 'billing_statement_actions', s.sid);
    const fresh = s.admin;
    const stale = fake.session({
      userId: (await k.rk.platform()).userId,
      roles: ['admin', 'user'],
      authTime: k.rk.kit.clock.now() - 60 * 60_000,
    });
    const noMoney = fake.platformKey({ scopes: ['platform:billing'] });
    const onlyMoney = fake.platformKey({ scopes: ['platform:billing.money'] });
    const today = new Date(k.rk.kit.clock.now()).toISOString().slice(0, 10);
    const bodies: Record<string, Record<string, unknown>> = {
      '/mark-invoiced': { revision: s.revision, number: 'INV-1', dueDate: today },
      '/mark-paid': { revision: s.revision, amountMinor: s.total, paidOn: today },
      '/mark-failed': { revision: s.revision, failedOn: today, reason: 'declined' },
      '/write-off': { revision: s.revision, reason: 'small_balance' },
      '/refund': {
        paymentId: 'pay-x',
        amountMinor: 1,
        refundedOn: today,
        reason: 'customer_request',
      },
    };
    for (const [path, body] of Object.entries(bodies)) {
      const url = sUrl(s.sid, path);
      const a = await post(k, url, noMoney, body);
      expect([a.status, await codeOf(a)], url).toEqual([403, 'MONEY_SCOPE_REQUIRED']);
      expect((await post(k, url, onlyMoney, body)).status, url).toBe(403);
      const b = await post(k, url, stale, body);
      expect([b.status, await codeOf(b)], url).toEqual([403, 'STEP_UP_REQUIRED']);
      const c = await post(k, url, fresh, body, null);
      expect([c.status, await codeOf(c)], url).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    }
    expect(await countOf(k, 'billing_payments', s.sid)).toBe(0);
    expect(await countOf(k, 'billing_statement_actions', s.sid)).toBe(before);
  });
});
