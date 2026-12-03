import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeEnv } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { withProviderDefinitions } from '../../billing/registry.testing.ts';
import { testProvider } from '../../billing/test-provider.testing.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { all } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';

const sent: unknown[] = [];
let env: AppEnv;
let app: ReturnType<typeof createApp>;
let restore: () => void;

beforeAll(async () => {
  const jobs = { send: async (m: unknown) => void sent.push(m) } as unknown as Queue;
  env = await makeEnv({ JOBS: jobs as AppEnv['JOBS'] });
  app = createApp({ stores: denyAllStores, clock: fixtures(env).clock });
  restore = withProviderDefinitions([testProvider('tp', { calls: [] })]);
}, 30_000);
afterAll(() => restore());

const exec = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;
const post = (provider: string, body: BodyInit, headers: Record<string, string> = {}, e = env) =>
  app.request(`/hooks/billing/${provider}`, { method: 'POST', body, headers }, e, exec);

const delivery = (id: string) =>
  JSON.stringify({
    id,
    events: [
      {
        type: 'invoice.voided',
        remoteEventId: id,
        occurredAt: 1,
        remoteCustomerId: 'cus_x',
        remoteInvoiceId: 'in_x',
      },
    ],
  });
const signed = { 'x-test-signature': 'ok' };

describe('POST /hooks/billing/:provider', () => {
  it('stores a duplicate delivery once, answers both, and queues one job', async () => {
    const before = sent.length;
    const a = await post('tp', delivery('ev-dup'), signed);
    const b = await post('tp', delivery('ev-dup'), signed);
    expect([a.status, b.status]).toEqual([200, 200]);
    const rows = await all(
      env.DB,
      'SELECT id FROM billing_inbound_events WHERE remote_event_id = ?',
      ['ev-dup'],
    );
    expect(rows).toHaveLength(1);
    expect(sent.length - before).toBe(1);
  });

  it('gives 404 for unknown and manual providers', async () => {
    for (const p of ['nope', 'manual'])
      expect((await post(p, delivery('ev-404'), signed)).status).toBe(404);
    const rows = await all(
      env.DB,
      'SELECT id FROM billing_inbound_events WHERE remote_event_id = ?',
      ['ev-404'],
    );
    expect(rows).toHaveLength(0);
  });

  it('gives 401 for a bad signature', async () => {
    expect((await post('tp', delivery('ev-bad'), { 'x-test-signature': 'no' })).status).toBe(401);
  });

  it('gives 413 for a body over 256 KB', async () => {
    const res = await post('tp', 'x'.repeat(256 * 1024 + 1), signed);
    expect(res.status).toBe(413);
  });

  it('answers 404 before 413 for an unknown provider with an oversized body', async () => {
    expect((await post('nope', 'x'.repeat(256 * 1024 + 1), signed)).status).toBe(404);
  });

  it('keys the rate limit by provider id, with or without a trailing slash', async () => {
    const keys: string[] = [];
    const spy = {
      ...env,
      RL_WEBHOOK: {
        limit: async ({ key }: { key: string }) => {
          keys.push(key);
          return { success: true };
        },
      },
    } as unknown as AppEnv;
    await post('tp', delivery('ev-rl-1'), signed, spy);
    await app.request(
      '/hooks/billing/tp/',
      { method: 'POST', body: delivery('ev-rl-2'), headers: signed },
      spy,
      exec,
    );
    const own = keys.filter((k) => k.startsWith('RL_WEBHOOK:billing:'));
    expect(own).toHaveLength(2);
    expect(own[0]).toMatch(/^RL_WEBHOOK:billing:tp:/);
    expect(own[1]).toBe(own[0]);
  });

  it('gives 503 without the rate-limit binding', async () => {
    const bare = { ...env, RL_WEBHOOK: undefined } as unknown as AppEnv;
    expect((await post('tp', delivery('ev-503'), signed, bare)).status).toBe(503);
  });
});
