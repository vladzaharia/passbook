import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  DeliverySchema,
  OAuthRunSchema,
  ToolConnectionListSchema,
  ToolLinkListSchema,
  ToolOpListSchema,
} from '../../../shared/contracts/workbench-connection-tools.ts';
import { workbenchKit } from './workbench-test-fixtures.ts';

let t: Awaited<ReturnType<typeof workbenchKit>>;
beforeAll(async () => {
  t = await workbenchKit();
});
afterAll(() => vi.unstubAllGlobals());

const BASE = '/workbench/connection-tools';
const LIVE = { 'x-passbook-mode': 'live' };

async function asMember() {
  const m = await t.member();
  const { token } = await t.wbMint(m.browser, m.orgId);
  return { headers: t.asClient(token), orgId: m.orgId };
}

async function pick(headers: Record<string, string>, key: 'webhook' | 'oauth') {
  const res = await t.call('GET', `${BASE}/connections`, headers);
  const list = ToolConnectionListSchema.parse(await res.json());
  const found = list.items.find((c) => c[key]);
  if (!found) throw new Error(`no ${key} twin`);
  return found.id;
}

describe('connection tools, Test', () => {
  it('lists twins and their sample links and ops', async () => {
    const { headers } = await asMember();
    const hook = await pick(headers, 'webhook');
    const links = ToolLinkListSchema.parse(
      await (
        await t.call('GET', `${BASE}/links?connection=${encodeURIComponent(hook)}`, headers)
      ).json(),
    );
    expect(links.items.length).toBeGreaterThan(0);
    const ops = ToolOpListSchema.parse(
      await (
        await t.call('GET', `${BASE}/ops?connection=${encodeURIComponent(hook)}`, headers)
      ).json(),
    );
    const dead = ops.items.find((o) => o.state === 'dead');
    expect(dead).toBeTruthy();
    const res = await t.call('POST', `${BASE}/ops/retry`, headers, {
      connection: hook,
      opId: dead?.id,
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { state: string }).state).toBe('pending');
  });

  it('accepts a signed sample, rejects an unsigned one and replays it with a fixed signature', async () => {
    const { headers } = await asMember();
    const connection = await pick(headers, 'webhook');
    const body = { connection, event: 'orders/paid', payload: '{"id":1042}' };
    const ok = DeliverySchema.parse(
      await (await t.call('POST', `${BASE}/sample`, headers, { ...body, sign: true })).json(),
    );
    expect(ok).toMatchObject({ accepted: true, status: 202, ref: '#1042' });
    const bad = DeliverySchema.parse(
      await (await t.call('POST', `${BASE}/sample`, headers, { ...body, sign: false })).json(),
    );
    expect(bad).toMatchObject({ accepted: false, status: 401, code: 'WEBHOOK_SIGNATURE' });
    const again = DeliverySchema.parse(
      await (await t.call('POST', `${BASE}/replay`, headers, body)).json(),
    );
    expect(again.accepted).toBe(true);
    await expectProblem(
      await t.call('POST', `${BASE}/sample`, headers, { ...body, payload: 'nope', sign: true }),
      400,
      'WEBHOOK_PAYLOAD',
    );
  });

  it('runs each OAuth outcome on the mock', async () => {
    const { headers } = await asMember();
    const connection = await pick(headers, 'oauth');
    const states: Record<string, string> = {
      grant: 'connected',
      refuse: 'refused',
      expire: 'expired',
      slow: 'connected',
      error: 'failed',
    };
    for (const [outcome, state] of Object.entries(states)) {
      const run = OAuthRunSchema.parse(
        await (await t.call('POST', `${BASE}/oauth`, headers, { connection, outcome })).json(),
      );
      expect(run.state).toBe(state);
    }
  });
});

describe('connection tools, Live', () => {
  it('refuses every tool with 403 WORKBENCH_TEST_ONLY', async () => {
    const { headers } = await asMember();
    const live = { ...headers, ...LIVE };
    const c = 'x';
    const calls: [string, string, unknown?][] = [
      ['GET', `${BASE}/connections`],
      ['GET', `${BASE}/links?connection=${c}`],
      ['GET', `${BASE}/ops?connection=${c}`],
      ['POST', `${BASE}/ops/retry`, { connection: c, opId: 'o' }],
      ['POST', `${BASE}/sample`, { connection: c, event: 'e', payload: '{}', sign: true }],
      ['POST', `${BASE}/replay`, { connection: c, event: 'e', payload: '{}' }],
      ['POST', `${BASE}/oauth`, { connection: c, outcome: 'grant' }],
    ];
    for (const [method, path, body] of calls)
      await expectProblem(await t.call(method, path, live, body), 403, 'WORKBENCH_TEST_ONLY');
  });
});
