import { beforeAll, describe, expect, it } from 'vitest';
import { KioskHelpViewSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import {
  call,
  kit,
  makeHelpSession,
  raise,
  setupActionFixture,
} from '../scan/help-raise-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';

beforeAll(setupActionFixture);

const bare = (h: Record<string, string>) =>
  kit.post(h, '/help', { topic: 'kiosk_help', idempotencyKey: key() });

describe('help views for a kiosk device', () => {
  it('raises with a kind-less body and answers a strict view', async () => {
    const s = await makeHelpSession();
    const k = await s.device('kiosk');
    const res = await bare(k.headers);
    expect(res.status, await res.clone().text()).toBe(200);
    const view = (await res.json()) as Record<string, unknown>;
    expect(KioskHelpViewSchema.safeParse(view).success).toBe(true);
    expect(Object.keys(view).sort()).toEqual(['expiresAt', 'id', 'onTheWay', 'state']);
    expect(view.state).toBe('open');
    expect(view.onTheWay).toBe(false);
  });

  it('reads and cancels as a view', async () => {
    const s = await makeHelpSession();
    const k = await s.device('kiosk');
    const { id } = (await (await bare(k.headers)).json()) as { id: string };
    const got = await kit.get(k.headers, `/help/${id}`);
    expect(KioskHelpViewSchema.safeParse(await got.json()).success).toBe(true);
    const cancelled = await call(k.headers, id, 'cancel');
    expect(cancelled.status, await cancelled.clone().text()).toBe(200);
    expect(KioskHelpViewSchema.safeParse(await cancelled.json()).success).toBe(true);
  });

  it('refuses a kind-less body from a staff device and keeps the staff shape', async () => {
    const s = await makeHelpSession();
    const res = await kit.post(s.first.headers, '/help', {
      topic: 'kiosk_help',
      idempotencyKey: key(),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const ok = await raise(s.first.headers);
    expect(Object.keys((await ok.json()) as object)).toEqual(['request', 'responders']);
  });
});
