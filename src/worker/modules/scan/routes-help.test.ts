import { beforeAll, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import {
  body,
  call,
  claim,
  code,
  kit,
  makeHelpSession,
  raise,
  raised,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';

beforeAll(setupActionFixture);

describe('raise', () => {
  it('stores a help request from a staff device and rings', async () => {
    const s = await makeHelpSession();
    const res = await raise(s.first.headers);
    expect(res.status, await res.clone().text()).toBe(200);
    const { request } = await body<{ request: { state: string; needs: string; kind: string } }>(
      res,
    );
    expect(request).toMatchObject({ state: 'open', needs: 'desk', kind: 'help' });
  });

  it('is idempotent on the key', async () => {
    const s = await makeHelpSession();
    const idempotencyKey = '0190a7b0-0000-7000-8000-000000000001';
    const a = await raised(s.first.headers, { idempotencyKey });
    const b = await raised(s.first.headers, { idempotencyKey });
    expect(b.id).toBe(a.id);
    const rows = await all(kit.env.DB, 'SELECT id FROM scan_help_requests WHERE session_id=?', [
      s.sessionId,
    ]);
    expect(rows).toHaveLength(1);
  });

  it('lets a kiosk raise a kiosk topic and refuses a staff topic', async () => {
    const s = await makeHelpSession();
    const k = await s.device('kiosk');
    expect((await raise(k.headers, { topic: 'kiosk_help' })).status).toBe(200);
    const k2 = await s.device('kiosk');
    expect((await raise(k2.headers, { topic: 'scanner_help' })).status).toBe(422);
  });

  it('refuses a Screen and a monitor', async () => {
    const s = await makeHelpSession();
    for (const role of ['monitor', 'customer'] as const) {
      const d = await s.device(role);
      expect(await code(await raise(d.headers))).toBe('HELP_FORBIDDEN');
    }
  });
});

describe('responder device guard', () => {
  it.each([
    ['kiosk', 'kiosk'],
    ['Screen', 'customer'],
    ['monitor', 'monitor'],
  ] as const)(
    '%s token gets HELP_RESPONDER_DEVICE on claim, release, approve, deny, handled',
    async (_n, role) => {
      const s = await makeHelpSession();
      const r = await raised(s.first.headers);
      const d = await s.device(role);
      // A live staff binding on the kiosk changes nothing.
      await s.bind(d, 'manager');
      const resolve = (outcome: string) =>
        call(d.headers, r.id, 'resolve', {
          outcome,
          version: r.version,
          idempotencyKey: '0190a7b0-0000-7000-8000-0000000000aa',
        });
      for (const res of [
        await claim(d.headers, r.id, r.version),
        await call(d.headers, r.id, 'release'),
        await resolve('approved'),
        await resolve('denied'),
        await resolve('handled'),
      ]) {
        expect(res.status).toBe(403);
        // The kiosk allowlist refuses the responder routes before the handler's own device check.
        expect(await code(res)).toBe(
          role === 'kiosk' ? 'KIOSK_NOT_ALLOWED' : 'HELP_RESPONDER_DEVICE',
        );
      }
    },
  );
});
