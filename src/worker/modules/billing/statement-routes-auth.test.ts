import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import {
  fake,
  type Kit,
  kit,
  post,
  ratedStatement,
  root,
  sUrl,
} from './statement-test-fixtures.ts';

let k: Kit;
beforeAll(async () => {
  k = await kit();
}, 30_000);

const codeOf = async (r: Response) => ((await r.json()) as { code: string }).code;
const actions = (sid: string) =>
  first<{ n: number }>(
    k.rk.kit.env.DB,
    'SELECT COUNT(*) AS n FROM billing_statement_actions WHERE statement_id = ?',
    [sid],
  );

describe('statement and credit money routes', () => {
  it('require the money scope for a key and a fresh step-up for a session, and an Idempotency-Key', async () => {
    const s = await ratedStatement(k, 100);
    const fresh = await root(k);
    const stale = fake.session({
      userId: (await k.rk.platform()).userId,
      roles: ['admin', 'user'],
      authTime: k.rk.kit.clock.now() - 60 * 60_000,
    });
    const noMoney = fake.platformKey({ scopes: ['platform:billing'] });
    const onlyMoney = fake.platformKey({ scopes: ['platform:billing.money'] });
    const urls = [
      sUrl(s.sid, '/approve'),
      sUrl(s.sid, '/rerate'),
      sUrl(s.sid, '/issue'),
      sUrl(s.sid, '/void'),
      sUrl(s.sid, '/reissue'),
      `/api/v1/platform/orgs/${s.orgId}/billing/credits/cr-${s.orgId}/revoke`,
    ];
    for (const url of urls) {
      const body = url.endsWith('/revoke')
        ? {}
        : url.endsWith('/void')
          ? { revision: 0, reason: 'duplicate' }
          : { revision: 0 };
      const a = await post(k, url, noMoney, body);
      expect([a.status, await codeOf(a)], url).toEqual([403, 'MONEY_SCOPE_REQUIRED']);
      expect((await post(k, url, onlyMoney, body)).status, url).toBe(403);
      const b = await post(k, url, stale, body);
      expect([b.status, await codeOf(b)], url).toEqual([403, 'STEP_UP_REQUIRED']);
      const c = await post(k, url, fresh, body, null);
      expect([c.status, await codeOf(c)], url).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    }
    expect((await actions(s.sid))?.n).toBe(0);
    const credit = await first<{ revoked_at: number | null }>(
      k.rk.kit.env.DB,
      'SELECT revoked_at FROM billing_credits WHERE id = ?',
      [`cr-${s.orgId}`],
    );
    expect(credit?.revoked_at).toBeNull();
  });
});
