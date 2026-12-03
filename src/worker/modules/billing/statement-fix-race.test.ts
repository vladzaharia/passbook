import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { type Kit, kit, post, ratedStatement, root, sUrl } from './statement-test-fixtures.ts';

let k: Kit;
beforeAll(async () => {
  k = await kit();
}, 30_000);

describe('two reissues of a void statement', () => {
  it('one wins and the other is a 409, never a 500', async () => {
    const s = await ratedStatement(k, 0);
    const admin = await root(k);
    const voided = await post(k, sUrl(s.sid, '/void'), admin, { revision: 0, reason: 'duplicate' });
    expect(voided.status).toBe(200);
    const [a, b] = await Promise.all([
      post(k, sUrl(s.sid, '/reissue'), admin, { revision: 1 }),
      post(k, sUrl(s.sid, '/reissue'), admin, { revision: 1 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(((await loser.json()) as { code: string }).code).toBe('STATEMENT_CONFLICT');
    const copies = await first<{ n: number }>(
      k.rk.kit.env.DB,
      'SELECT COUNT(*) AS n FROM billing_statements WHERE replaces_id = ?',
      [s.sid],
    );
    expect(copies?.n).toBe(1);
  });
});
