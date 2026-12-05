import { beforeAll, describe, expect, it } from 'vitest';
import { KioskHelpViewSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import { run } from '../../platform/db.ts';
import { ONLINE_MS } from '../scan/dto-console.ts';
import {
  call,
  kit,
  makeHelpSession,
  raise,
  setupActionFixture,
} from '../scan/help-raise-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { answererSignedIn } from './repo-help-route.ts';

beforeAll(setupActionFixture);

/** The session's desk handheld has not been seen lately: nobody can answer. */
const quiet = async <T extends { first: { id: string } }>(s: T) => {
  await run(kit.env.DB, 'UPDATE scanners SET last_seen_at = 0 WHERE id = ?', [s.first.id]);
  return s;
};

const bare = (h: Record<string, string>) =>
  kit.post(h, '/help', { topic: 'kiosk_help', idempotencyKey: key() });

describe('help views for a kiosk device', () => {
  it('raises with a kind-less body and answers a strict view', async () => {
    const s = await quiet(await makeHelpSession());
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
    expect(Object.keys((await ok.json()) as object)).toEqual([
      'request',
      'responders',
      'needsLevel',
      'reachable',
    ]);
  });
  it('promises nothing with no one to ring, then on the way once a connection takes help (K-D20)', async () => {
    const s = await quiet(await makeHelpSession());
    const k = await s.device('kiosk');
    const none = (await (await bare(k.headers)).json()) as { id: string; onTheWay: boolean };
    expect(none.onTheWay).toBe(false);
    await call(k.headers, none.id, 'cancel');
    const k2 = await (await quiet(await makeHelpSession())).device('kiosk');
    await run(
      kit.env.DB,
      `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at)
       VALUES (?, ?, 'live', 'https://example.test/h', '["help_request.opened"]', 'v1', 1, 1)`,
      [key(), kit.org.id],
    );
    const routed = (await (await bare(k2.headers)).json()) as { onTheWay: boolean };
    expect(routed.onTheWay).toBe(true);
  });

  it('promises nothing while the platform event feed is off, as the feed emits nothing (K-D20)', async () => {
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('platform', 'events.feed', '"off"', 1)`,
    );
    try {
      const k = await (await quiet(await makeHelpSession())).device('kiosk');
      await run(
        kit.env.DB,
        `INSERT OR IGNORE INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at)
         VALUES (?, ?, 'live', 'https://example.test/h2', '["help_request.opened"]', 'v1', 1, 1)`,
        [key(), kit.org.id],
      );
      const view = (await (await bare(k.headers)).json()) as { onTheWay: boolean };
      expect(view.onTheWay).toBe(false);
    } finally {
      await run(
        kit.env.DB,
        `DELETE FROM settings WHERE scope = 'platform' AND key = 'events.feed'`,
      );
    }
  });

  it('counts only an online Desk or Manager device signed in, not Door scanners, kiosks or a stale device (K-D20)', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const door = await s.device('scan');
    await s.bind(door, 'door');
    await s.device('kiosk');
    const ask = (needs: 'desk' | 'manager') =>
      answererSignedIn(kit.env.DB, {
        orgId: kit.org.id,
        mode: 'live',
        sessionId: s.sessionId,
        needs,
        now: kit.clock.now(),
      });
    expect(await ask('desk')).toBe(false);
    const manager = await s.device('scan');
    await s.bind(manager, 'manager');
    const seen = (at: number) =>
      run(kit.env.DB, 'UPDATE scanners SET last_seen_at = ? WHERE id = ?', [at, manager.id]);
    await seen(kit.clock.now() - ONLINE_MS - 1);
    await run(kit.env.DB, 'UPDATE scanners SET last_seen_at = ? WHERE id = ?', [
      kit.clock.now(),
      door.id,
    ]);
    expect(await ask('desk')).toBe(false);
    await seen(kit.clock.now());
    expect(await ask('desk')).toBe(true);
    expect(await ask('manager')).toBe(true);
  });
});
