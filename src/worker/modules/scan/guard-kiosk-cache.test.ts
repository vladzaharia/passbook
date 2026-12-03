import { beforeEach, describe, expect, it } from 'vitest';
import { countD1, fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { createScannerStore } from './auth-store.ts';
import { guardCacheSize, resetGuardCache } from './guard-cache.ts';
import { key, ORIGIN, codeOf as passInput, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;

beforeEach(async () => {
  resetGuardCache();
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

const send = (method: string, path: string, headers: Record<string, string>) =>
  app.request(
    `${ORIGIN}/api/v1/scan${path}`,
    {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      ...(method === 'GET'
        ? {}
        : { body: JSON.stringify({ kind: 'email', value: 'a@example.com' }) }),
    },
    kit.env,
  );
const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;

describe('the kiosk gate on a warm guard cache', () => {
  it('refuses a paused device on the next guest request', async () => {
    const k = await pairKiosk(kit, templateId);
    expect((await send('POST', '/kiosk/lookup', k.headers)).status).toBe(200);
    expect(guardCacheSize()).toBe(1);
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      kit.clock.now(),
      k.id,
    ]);
    const counted = countD1(kit.env.DB);
    const original = kit.env.DB;
    Object.assign(kit.env, { DB: counted.db });
    let res: Response;
    try {
      res = await send('POST', '/kiosk/lookup', k.headers);
    } finally {
      Object.assign(kit.env, { DB: original });
    }
    expect([res.status, await codeOf(res)]).toEqual([409, 'KIOSK_PAUSED']);
    // The value came from the hit's own read, not a separate SELECT.
    expect(counted.sql().filter((q) => /SELECT paused_at FROM scanners/.test(q))).toEqual([]);
  });

  it('enforces a network lock set after the entry was cached', async () => {
    const k = await pairKiosk(kit, templateId);
    const from = { ...k.headers, 'cf-connecting-ip': '198.51.100.7' };
    expect((await send('POST', '/kiosk/lookup', from)).status).toBe(200);
    await run(
      kit.env.DB,
      `UPDATE scanners SET settings = json_set(settings, '$.kiosk.network.cidrs', json(?)) WHERE id = ?`,
      [JSON.stringify(['203.0.113.0/24']), k.id],
    );
    const res = await send('POST', '/kiosk/lookup', from);
    expect([res.status, await codeOf(res)]).toEqual([403, 'KIOSK_NETWORK']);
  });

  it('applies the allow-list at once to a device switched to kiosk after a warm request', async () => {
    const d = await kit.scanner({});
    expect((await send('GET', '/session', d.headers)).status).toBe(200);
    expect(guardCacheSize()).toBe(1);
    await run(kit.env.DB, `UPDATE scanners SET device_role = 'kiosk' WHERE id = ?`, [d.id]);
    const res = await send('GET', '/devices', d.headers);
    expect([res.status, await codeOf(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
  });

  it('refuses a non-allowlisted route of a kiosk on a warm entry', async () => {
    const k = await pairKiosk(kit, templateId);
    expect((await send('POST', '/kiosk/lookup', k.headers)).status).toBe(200);
    const res = await send('GET', '/devices', k.headers);
    expect([res.status, await codeOf(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
  });

  it('refuses a scan action at once when a staff-less device is switched to kiosk', async () => {
    const pass = await kit.scanPass(templateId);
    const d = await kit.scanner({ templateIds: [templateId], settings: { staffSignIn: false } });
    const act = () =>
      kit.post(d.headers, '/actions', {
        input: passInput(pass),
        clientTs: kit.clock.now(),
        idempotencyKey: key(),
        actionId: 'enter',
      });
    expect((await act()).status).toBe(200);
    await run(kit.env.DB, `UPDATE scanners SET device_role = 'kiosk' WHERE id = ?`, [d.id]);
    const before = await kit.env.DB.prepare('SELECT COUNT(*) AS n FROM scans').first<{
      n: number;
    }>();
    const res = await act();
    expect([res.status, await codeOf(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
    const after = await kit.env.DB.prepare('SELECT COUNT(*) AS n FROM scans').first<{
      n: number;
    }>();
    expect(after?.n).toBe(before?.n);
  });
});
