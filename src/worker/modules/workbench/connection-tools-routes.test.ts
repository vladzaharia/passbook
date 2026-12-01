import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { ToolConnectionListSchema } from '../../../shared/contracts/workbench-connection-tools.ts';
import { workbenchKit } from './workbench-test-fixtures.ts';

let t: Awaited<ReturnType<typeof workbenchKit>>;
beforeAll(async () => {
  t = await workbenchKit();
});
afterAll(() => vi.unstubAllGlobals());

const BASE = '/workbench/connection-tools';

async function asMember() {
  const m = await t.member();
  const { token } = await t.wbMint(m.browser, m.orgId);
  return { headers: t.asClient(token), orgId: m.orgId };
}

describe('connection tool routes', () => {
  it('lists an empty org in Test and hides a connection that is not the org own', async () => {
    const { headers } = await asMember();
    const list = ToolConnectionListSchema.parse(
      await (await t.call('GET', `${BASE}/connections`, headers)).json(),
    );
    expect(list.items).toEqual([]);
    const id = '0190a000-0000-7000-8000-000000000000';
    await expectProblem(
      await t.call('GET', `${BASE}/links?connection=${id}`, headers),
      404,
      'CONNECTION_NOT_FOUND',
    );
  });

  it('refuses every tool in Live with 403 WORKBENCH_TEST_ONLY', async () => {
    const { headers } = await asMember();
    const live = { ...headers, 'x-passbook-mode': 'live' };
    const c = '0190a000-0000-7000-8000-000000000000';
    const calls: [string, string, unknown?][] = [
      ['GET', `${BASE}/connections`],
      ['GET', `${BASE}/links?connection=${c}`],
      ['GET', `${BASE}/ops?connection=${c}`],
      ['POST', `${BASE}/ops/retry`, { connection: c, opId: c }],
      ['POST', `${BASE}/sample`, { connection: c, event: 'e', payload: '{}', sign: true }],
      ['POST', `${BASE}/replay`, { connection: c, event: 'e', payload: '{}' }],
      ['POST', `${BASE}/oauth`, { connection: c, outcome: 'grant' }],
    ];
    for (const [method, path, body] of calls)
      await expectProblem(await t.call(method, path, live, body), 403, 'WORKBENCH_TEST_ONLY');
    expect(calls).toHaveLength(7);
  });
});
