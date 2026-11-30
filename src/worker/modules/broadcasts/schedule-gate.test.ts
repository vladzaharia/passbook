import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { type BroadcastAuth, type BroadcastKit, broadcastAuth, broadcastKit } from './test-kit.ts';

const ORIGIN = 'https://wallet.test';
let kit: BroadcastKit;
let auth: BroadcastAuth;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await broadcastKit();
  auth = await broadcastAuth(kit, ORIGIN);
  app = createApp({ stores: auth.stores, clock: kit.clock });
});

const setScheduled = (value: 0 | 1) =>
  run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, 'messages.scheduled', ?, 1)`,
    [kit.org.id, String(value)],
  );

const send = (path: string, body: unknown, mode: 'live' | 'test', method = 'POST') =>
  app.request(
    `${ORIGIN}/api/v1/broadcasts${path}`,
    {
      method,
      headers: { ...auth.admin({ mode }), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    kit.env,
  );

const body = (extra: Record<string, unknown>) => ({
  orgId: kit.org.id,
  kind: 'message',
  target: { templateIds: [kit.messaging.id] },
  patch: { message: 'Hello' },
  ...extra,
});
const at = () => kit.clock.now() + 3_600_000;

describe('scheduled broadcasts need messages.scheduled', () => {
  it('a plan with it schedules in Live', async () => {
    await setScheduled(1);
    expect((await send('', body({ send: 'schedule', at: at() }), 'live')).status).toBe(201);
  });

  it('Stub in Live: schedule, send a draft later and edit into a schedule are refused', async () => {
    await setScheduled(0);
    const refused = await send('', body({ send: 'schedule', at: at() }), 'live');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      code: 'FEATURE_NOT_INCLUDED',
      feature: 'messages.scheduled',
    });
    const draft = (await (await send('', body({ send: 'draft' }), 'live')).json()) as {
      id: string;
    };
    const later = await send(`/${draft.id}/send`, { at: at() }, 'live');
    expect(later.status).toBe(403);
    const edit = await send(`/${draft.id}`, body({ send: 'schedule', at: at() }), 'live', 'PATCH');
    expect(edit.status).toBe(403);
  });

  it('Stub still saves a draft and sends at once in Live', async () => {
    await setScheduled(0);
    expect((await send('', body({ send: 'draft' }), 'live')).status).toBe(201);
    expect((await send('', body({ send: 'now' }), 'live')).status).toBe(201);
  });

  it('Stub in Test is waived: a Test broadcast schedules', async () => {
    await setScheduled(0);
    const made = await send('', body({ send: 'schedule', at: at() }), 'test');
    expect(made.status).toBe(201);
    const draft = (await (await send('', body({ send: 'draft' }), 'test')).json()) as {
      id: string;
    };
    expect((await send(`/${draft.id}/send`, { at: at() }, 'test')).status).toBe(200);
  });
});
