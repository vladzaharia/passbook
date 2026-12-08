import { describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { run } from '../../platform/db.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import {
  auditsOf,
  boundKiosk,
  codeFrom,
  giveRefusal,
  menuKit,
  send,
} from './staff-menu-test-fixtures.ts';

const m = menuKit();
const admittedOf = async (kit: ReturnType<typeof m>, scannerId: string) =>
  (await auditsOf(kit, 'scan.kiosk.admit'))
    .filter((a) => a.actor_id === scannerId)
    .map((a) => JSON.parse(a.detail).admitted);

describe('Admit anyway', () => {
  it('lets the last refused guest in, audited with the staff member and the scanner', async () => {
    const { staff, k } = await boundKiosk(m(), 'desk');
    const refusal = await giveRefusal(m(), k);
    expect(refusal.kind).toBe('heads_up');
    const res = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect([res.status, await res.clone().json()]).toEqual([200, expect.anything()]);
    const view = KioskViewSchema.parse(await res.json());
    expect(view.screen).toBe('welcome');
    const [audit] = await auditsOf(m(), 'scan.kiosk.admit');
    expect(audit?.actor_id).toBe(k.id);
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({ scannerId: k.id, staffId: staff.id });
  });

  it('lets the same refusal in only once', async () => {
    const { k } = await boundKiosk(m(), 'desk');
    await giveRefusal(m(), k);
    const first = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect(KioskViewSchema.parse(await first.json()).screen).toBe('welcome');
    const again = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect([again.status, await codeFrom(again)]).toEqual([409, 'KIOSK_NO_REFUSAL']);
    expect(await admittedOf(m(), k.id)).toEqual([1]);
  });

  it('keeps a single-entry refusal refused: see the desk, nothing admitted or audited', async () => {
    const { k } = await boundKiosk(m(), 'desk', {}, { checkIn: { mode: 'single' } });
    await giveRefusal(m(), k);
    const res = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect([res.status, await codeFrom(res)]).toEqual([409, 'KIOSK_REFUSAL_NOT_OVERRIDABLE']);
    expect(await admittedOf(m(), k.id)).toEqual([]);
  });

  it('needs a last refusal', async () => {
    const { k } = await boundKiosk(m(), 'desk');
    const res = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect([res.status, await codeFrom(res)]).toEqual([409, 'KIOSK_NO_REFUSAL']);
  });

  it('refuses a stale refusal', async () => {
    const { k } = await boundKiosk(m(), 'desk');
    await giveRefusal(m(), k);
    m().kit.clock.advance(300_000);
    await run(
      m().kit.env.DB,
      'UPDATE scanners SET staff_since = ?, staff_seen_at = ? WHERE id = ?',
      [m().kit.clock.now(), m().kit.clock.now(), k.id],
    );
    const res = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect([res.status, await codeFrom(res)]).toEqual([409, 'KIOSK_NO_REFUSAL']);
  });

  it('refuses a person below the override role', async () => {
    const { k } = await boundKiosk(m(), 'door', { kioskOverrideRole: 'manager' });
    await giveRefusal(m(), k);
    const res = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect([res.status, await codeFrom(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
  });

  it('refuses a stale handle', async () => {
    const { k } = await boundKiosk(m(), 'desk');
    const res = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { handles: ['nope'] });
    expect([res.status, await codeFrom(res)]).toEqual([409, 'KIOSK_HANDLE_STALE']);
  });

  it('does not reach another org', async () => {
    const { k } = await boundKiosk(m(), 'desk');
    const other = await makeOrg(m().kit.fx);
    await giveRefusal(m(), k);
    await run(m().kit.env.DB, 'UPDATE scans SET org_id = ? WHERE actor_key = ?', [
      other.id,
      `s:${k.id}`,
    ]);
    const res = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect(await codeFrom(res)).toBe('KIOSK_NO_REFUSAL');
  });
});

describe('a guest or an expired binding', () => {
  const routes = [
    ['/kiosk/staff/admit', { lastRefusal: true }],
    ['/kiosk/staff/pause', {}],
    ['/kiosk/staff/resume', {}],
    ['/kiosk/staff/exit', { pin: '123456' }],
  ] as const;

  it('is refused on every menu route without a binding', async () => {
    const k = await pairKiosk(m().kit, m().templateId, {}, { settings: { staffSignIn: true } });
    for (const [path, body] of routes) {
      const res = await send(m(), 'POST', path, k.headers, body);
      expect([path, res.status, await codeFrom(res)]).toEqual([path, 403, 'STAFF_REQUIRED']);
    }
  });

  it('is refused on every menu route once the binding is past 60 s idle', async () => {
    const { k } = await boundKiosk(m(), 'manager');
    m().kit.clock.advance(61_000);
    for (const [path, body] of routes) {
      const res = await send(m(), 'POST', path, k.headers, body);
      expect([path, res.status, await codeFrom(res)]).toEqual([path, 403, 'STAFF_REQUIRED']);
    }
  });
});

describe('not for an admin session, an API key or a terminal', () => {
  const routes = [
    ['/kiosk/staff/admit', { lastRefusal: true }],
    ['/kiosk/staff/pause', {}],
    ['/kiosk/staff/resume', {}],
    ['/kiosk/staff/exit', { pin: '123456' }],
  ] as const;

  it('refuses every menu route with the exact code', async () => {
    const terminal = await m().kit.scanner({ kind: 'terminal', templateIds: [m().templateId] });
    const callers = {
      admin: m().fake.admin(),
      key: m().fake.apiKey({ orgId: m().kit.org.id, scopes: ['scanning:write'] }),
      terminal: terminal.headers,
    };
    const expected = {
      admin: [422, 'SCAN_SCOPE_REQUIRED'],
      key: [403, 'MISSING_SCOPE'],
      terminal: [403, 'KIOSK_ONLY'],
    } as const;
    for (const [who, headers] of Object.entries(callers))
      for (const [path, body] of routes) {
        const res = await send(m(), 'POST', path, headers, body);
        expect([who, path, res.status, await codeFrom(res)]).toEqual([
          who,
          path,
          ...expected[who as keyof typeof expected],
        ]);
      }
  });
});

describe('Pause and resume at the device', () => {
  it('pauses, refuses a scan-type route, resumes, and audits both', async () => {
    const { k } = await boundKiosk(m(), 'desk');
    const paused = await send(m(), 'POST', '/kiosk/staff/pause', k.headers);
    expect([paused.status, await paused.json()]).toEqual([200, { paused: true }]);
    const blocked = await send(m(), 'POST', '/kiosk/lookup', k.headers, {
      kind: 'email',
      value: 'a@b.co',
    });
    expect(await codeFrom(blocked)).toBe('KIOSK_PAUSED');
    const resumed = await send(m(), 'POST', '/kiosk/staff/resume', k.headers);
    expect([resumed.status, await resumed.json()]).toEqual([200, { paused: false }]);
    const again = await send(m(), 'POST', '/kiosk/lookup', k.headers, {
      kind: 'email',
      value: 'a@b.co',
    });
    expect(await codeFrom(again)).not.toBe('KIOSK_PAUSED');
    const [audit] = await auditsOf(m(), 'scan.device.pause');
    const detail = JSON.parse(audit?.detail ?? '{}');
    expect(detail).toMatchObject({ via: 'kiosk_menu', status: 'paused' });
    expect(detail).not.toHaveProperty('pinMode');
    expect(detail).not.toHaveProperty('pinEntered');
  });

  it('needs the exit role', async () => {
    const { k } = await boundKiosk(m(), 'door', { kioskExitRole: 'manager' });
    const res = await send(m(), 'POST', '/kiosk/staff/pause', k.headers);
    expect([res.status, await codeFrom(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
  });
});
