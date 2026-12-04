import { beforeAll, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import {
  call,
  claim,
  kit,
  makeHelpSession,
  resolve,
  setupActionFixture,
} from '../scan/help-raise-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';

beforeAll(setupActionFixture);

describe('what a kiosk may do with help', () => {
  it('cannot list, claim or resolve (403), and still reads and cancels its own', async () => {
    const s = await makeHelpSession();
    const k = await s.device('kiosk');
    const made = await kit.post(k.headers, '/help', { topic: 'kiosk_help', idempotencyKey: key() });
    const { id } = (await made.json()) as { id: string };
    expect((await kit.get(k.headers, '/help')).status).toBe(403);
    expect((await claim(k.headers, id, 1)).status).toBe(403);
    expect((await resolve(k.headers, id, 'handled', 1)).status).toBe(403);
    expect((await call(k.headers, id, 'release')).status).toBe(403);
    expect((await kit.get(k.headers, `/help/${id}`)).status).toBe(200);
    expect((await call(k.headers, id, 'cancel')).status).toBe(200);
  });

  it('cannot read or cancel the request of another kiosk', async () => {
    const s = await makeHelpSession();
    const a = await s.device('kiosk');
    const b = await s.device('kiosk');
    const { id } = (await (
      await kit.post(a.headers, '/help', { topic: 'kiosk_help', idempotencyKey: key() })
    ).json()) as { id: string };
    expect((await kit.get(b.headers, `/help/${id}`)).status).toBeGreaterThanOrEqual(403);
    expect((await call(b.headers, id, 'cancel')).status).toBeGreaterThanOrEqual(403);
  });
});

void setLimit;
