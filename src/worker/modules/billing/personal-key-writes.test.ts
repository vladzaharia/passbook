// A platform key cannot tell a personal org from an unknown one on a billing write.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fixtures, makeApiKey, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const strip = ({ instance: _i, requestId: _r, ...rest }: Record<string, unknown>) => rest;

it('answers a credit on a personal org as on an unknown org', async () => {
  const fx = fixtures(h.env, h.clock);
  const made = await makeApiKey(fx, {
    orgId: null,
    kind: 'platform',
    scopes: ['platform:billing', 'platform:billing.money'],
    expiresAt: h.clock.now() + 30 * 86_400_000,
    ipAllow: ['198.51.100.0/24'],
  });
  const headers = {
    ...made.headers,
    'cf-connecting-ip': '198.51.100.7',
    'idempotency-key': 'credit-key-1',
  };
  const personal = (await makeOrg(fx, { personalUserId: (await makeUser(fx)).id })).id;
  const credit = (id: string) =>
    h.call(`/api/v1/platform/orgs/${id}/billing/credits`, {
      method: 'POST',
      headers,
      json: {
        amountMinor: 100,
        currency: 'usd',
        reason: 'goodwill',
        note: 'probe',
        expiresAt: null,
      },
    });
  const a = await credit(personal);
  const b = await credit('no-such-org');
  await expectProblem(a, 404, 'ORG_NOT_FOUND');
  expect(b.status).toBe(a.status);
  expect(strip((await a.json()) as Record<string, unknown>)).toEqual(
    strip((await b.json()) as Record<string, unknown>),
  );
});
