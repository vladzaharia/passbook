import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeSession, type SessionFixture } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { connectors } from '../../connectors/registry.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { defaultObjects, objectSelected, resolveObjects } from './objects.ts';
import { addMembership, createDemo, type Kit, makeKit } from './test-kit.ts';
import { receiveWebhook } from './webhooks.ts';

let kit: Kit;
let session: SessionFixture;
let app: ReturnType<typeof createApp>;
let n = 0;

beforeAll(async () => {
  kit = await makeKit();
  session = await makeSession(kit, { userId: kit.actor.id, roles: ['admin', 'user'] });
  await addMembership(kit, kit.actor.id, ['org_admin']);
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(kit.env, kit.clock),
      apiKeys: createApiKeyStore(kit.env, kit.clock),
    },
    clock: kit.clock,
  });
});
afterAll(() => vi.restoreAllMocks());

const call = (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) =>
  app.request(
    path,
    {
      method,
      headers: { ...session.headers, 'content-type': 'application/json', ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    kit.env,
  );
const objects = async (type: string) =>
  (await (await call('GET', `/api/v1/connectors/${type}/objects?orgId=${kit.org.id}`)).json()) as {
    items: { key: string; label: string; required: boolean; scope: string | null }[];
  };
const createStripe = (extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  call(
    'POST',
    '/api/v1/connections',
    {
      orgId: kit.org.id,
      connectorType: 'stripe',
      name: `Stripe ${++n}`,
      config: { recipe: 'stripe-subscriptions' },
      mode: 'webhook',
      webhookSecret: `whsec_${crypto.randomUUID()}`,
      ...extra,
    },
    headers,
  );

describe('connector objects', () => {
  it('every registered connector declares objects, and several need objectOf', () => {
    for (const def of connectors.list()) {
      expect(Object.keys(def.objects ?? {}).length, def.type).toBeGreaterThan(0);
      if (Object.keys(def.objects ?? {}).length > 1) expect(def.objectOf, def.type).toBeDefined();
    }
  });

  it('lists a vendor sender by its recipes and a plain connector as one required object', async () => {
    expect((await objects('stripe')).items).toEqual([
      {
        key: 'subscriptions',
        label: 'Subscriptions',
        required: false,
        scope: 'Read subscriptions',
      },
      { key: 'payments', label: 'Payments', required: false, scope: 'Read payments' },
    ]);
    for (const type of ['http-json', 'webhook-push', 'csv-url', 'file-upload', 'demo']) {
      expect((await objects(type)).items, type).toEqual([
        { key: 'records', label: 'Records', required: true, scope: null },
      ]);
    }
  });

  it('answers an unknown type with 404 and treats Test mode as the sibling catalog routes do', async () => {
    expect((await call('GET', `/api/v1/connectors/nope/objects?orgId=${kit.org.id}`)).status).toBe(
      404,
    );
    const test = { 'x-passbook-mode': 'test' };
    const sibling = await call(
      'GET',
      `/api/v1/connectors/stripe?orgId=${kit.org.id}`,
      undefined,
      test,
    );
    const own = await call(
      'GET',
      `/api/v1/connectors/stripe/objects?orgId=${kit.org.id}`,
      undefined,
      test,
    );
    expect(own.status).toBe(sibling.status);
  });
});

describe('connection objects', () => {
  it('stores the requested objects, defaults to the sender own, and returns them', async () => {
    const plain = await createStripe();
    expect(plain.status).toBe(201);
    expect(((await plain.json()) as { objects: string[] }).objects).toEqual(['subscriptions']);
    const both = await createStripe({ objects: ['payments', 'subscriptions'] });
    const dto = (await both.json()) as { id: string; objects: string[] };
    expect(dto.objects).toEqual(['subscriptions', 'payments']);
    const stored = await first<{ objects: string }>(
      kit.env.DB,
      'SELECT objects FROM connections WHERE id = ?',
      [dto.id],
    );
    expect(JSON.parse(stored?.objects ?? 'null')).toEqual(['subscriptions', 'payments']);
    const read = (await (await call('GET', `/api/v1/connections/${dto.id}`)).json()) as {
      objects: string[];
    };
    expect(read.objects).toEqual(['subscriptions', 'payments']);
  });

  it('always includes required objects and refuses an unknown key', async () => {
    const demo = await createDemo(kit, { objects: [] } as never);
    expect(demo.objects).toEqual(['records']);
    const bad = await createStripe({ objects: ['orders'] });
    expect(bad.status).toBe(422);
  });

  it('updates the objects', async () => {
    const dto = (await (await createStripe()).json()) as { id: string };
    const res = await call('PATCH', `/api/v1/connections/${dto.id}`, { objects: ['payments'] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { objects: string[] }).objects).toEqual(['payments']);
  });

  it('shows a row made before the column as the objects it syncs', async () => {
    const dto = (await (await createStripe()).json()) as { id: string };
    await run(kit.env.DB, 'UPDATE connections SET objects = NULL WHERE id = ?', [dto.id]);
    const read = (await (await call('GET', `/api/v1/connections/${dto.id}`)).json()) as {
      objects: string[];
    };
    expect(read.objects).toEqual(['subscriptions']);
  });
});

describe('objects refusals', () => {
  it('refuses an unknown key on update with 422 at objects.N and keeps the stored objects', async () => {
    const dto = (await (await createStripe()).json()) as { id: string };
    const res = await call('PATCH', `/api/v1/connections/${dto.id}`, {
      objects: ['payments', 'orders'],
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { issues?: { path: string }[] };
    expect(body.issues?.map((e) => e.path)).toEqual(['objects.1']);
    const read = (await (await call('GET', `/api/v1/connections/${dto.id}`)).json()) as {
      objects: string[];
    };
    expect(read.objects).toEqual(['subscriptions']);
  });

  it('refuses create with objects from a Test-mode caller and stores nothing', async () => {
    const res = await createStripe({ objects: ['payments'] }, { 'x-passbook-mode': 'test' });
    expect(res.status).toBe(404);
    expect(
      await first(kit.env.DB, 'SELECT id FROM connections WHERE name = ?', [`Stripe ${n}`]),
    ).toBeNull();
  });

  it('refuses update with objects from a Test-mode caller and leaves them unchanged', async () => {
    const dto = (await (await createStripe()).json()) as { id: string };
    const res = await call(
      'PATCH',
      `/api/v1/connections/${dto.id}`,
      { objects: ['payments'] },
      { 'x-passbook-mode': 'test' },
    );
    expect(res.status).toBe(404);
    const stored = await first<{ objects: string }>(
      kit.env.DB,
      'SELECT objects FROM connections WHERE id = ?',
      [dto.id],
    );
    expect(JSON.parse(stored?.objects ?? 'null')).toEqual(['subscriptions']);
  });
});

describe('objects gate', () => {
  const stripe = connectors.get('stripe');
  const config = { recipe: 'stripe-subscriptions' };

  it('skips records of an unselected object, and keeps everything for a null selection', () => {
    if (!stripe) throw new Error('stripe missing');
    expect(objectSelected(stripe, config, null)).toBe(true);
    expect(objectSelected(stripe, config, ['subscriptions'])).toBe(true);
    expect(objectSelected(stripe, config, ['payments'])).toBe(false);
    expect(defaultObjects(stripe, config)).toEqual(['subscriptions']);
    expect(resolveObjects(stripe, config, ['payments'])).toEqual(['payments']);
  });

  it('acknowledges but does not stage a webhook of an unselected object', async () => {
    const secret = `whsec_${crypto.randomUUID()}`;
    const made = (await (
      await createStripe({ webhookSecret: secret, objects: ['payments'] })
    ).json()) as { id: string };
    const body = JSON.stringify({
      id: 'evt_1',
      object: 'event',
      type: 'customer.subscription.updated',
      created: Math.floor(kit.clock.now() / 1000),
      livemode: true,
      data: {
        object: { id: 'sub_1', object: 'subscription', status: 'active', customer: 'cus_1' },
      },
    });
    const t = Math.floor(kit.clock.now() / 1000);
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sig = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)),
    );
    const hex = [...sig].map((x) => x.toString(16).padStart(2, '0')).join('');
    const before = kit.seams.jobs.length;
    const info = vi.spyOn(kit.sctx.log, 'info');
    await receiveWebhook(
      kit.sctx,
      made.id,
      new Request('https://wallet.test/hooks/connections/x', {
        method: 'POST',
        body,
        headers: { 'stripe-signature': `t=${t},v1=${hex}` },
      }),
    );
    expect(kit.seams.jobs.length).toBe(before);
    expect(info.mock.calls.find((c) => c[0] === 'connection.webhook_ignored')?.[1]).toMatchObject({
      code: 'CONNECTION_OBJECT_OFF',
    });
  });
});
