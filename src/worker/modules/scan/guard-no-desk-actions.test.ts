import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import {
  DISPLAY_TPL,
  personInside,
  station,
  trackedZone,
  useKit,
} from './occupancy/whos-in-test-fixtures.ts';
import { key } from './test-kit.ts';

const SCREEN_REACHABLE = [
  'GET /session',
  'POST /tag-programs',
  'POST /tag-programs/x/auth',
  'POST /tag-programs/x/probe',
  'POST /tag-programs/x/reauth',
  'POST /tag-programs/x/result',
  'POST /tag-programs/x/abort',
  'POST /batch',
  'GET /branding/logo',
  'POST /help',
  'GET /help',
  'GET /help/x',
  'POST /help/x/claim',
  'POST /help/x/release',
  'POST /help/x/resolve',
  'POST /help/x/cancel',
  'POST /help/x/notes',
  'GET /kiosk/config',
  'POST /kiosk/heartbeat',
  'POST /kiosk/handoff/x/revoke',
  'GET /kiosk/live',
  'POST /kiosk/approve/pin',
  'POST /kiosk/approve',
  'POST /kiosk/staff/admit',
  'POST /kiosk/staff/pause',
  'POST /kiosk/staff/resume',
  'POST /kiosk/staff/exit',
  'POST /kiosk/staff/profile-attempt/action',
  'POST /kiosk/staff/profile-desk/challenge',
  'POST /kiosk/staff/profile-desk/open',
  'POST /kiosk/staff/profile-desk/resolve',
  'POST /kiosk/staff/profile-desk/challenge/cancel',
  'POST /kiosk/staff/profile-desk/cancel',
  'POST /kiosk/staff/profile-desk/admit',
  'POST /kiosk/staff/profile-desk/card-only/preview',
  'POST /kiosk/staff/profile-desk/card-only/save',
  'POST /kiosk/staff/profile-desk/card-only/view',
  'POST /kiosk/staff/profile-desk/card-only/outcome',
  'POST /kiosk/lookup',
  'POST /kiosk/code',
  'POST /kiosk/confirm',
  'POST /kiosk/staff/lookup',
  'POST /kiosk/walk-in',
  'POST /device/diagnostics',
  'GET /device/type',
  'GET /approvers',
  'POST /device',
  'GET /me/access',
  'GET /kiosk/hosts',
  'GET /live',
  'GET /live/passes/x/assets/member.png',
  'POST /live/beat',
];

let tpl: string;
beforeAll(async () => {
  await setupActionFixture();
  useKit(kit);
  tpl = await kit.scanTemplate('Gym', DISPLAY_TPL as never);
});

describe('no acting monitor (SD12)', () => {
  it('a monitor token never acts, whatever its settings say and whoever is signed in', async () => {
    const pool = await trackedZone();
    const place = `zone:${pool.id}`;
    const p = await personInside(tpl, 'Stays In', [place]);
    const monitor = await kit.scanner({
      deviceRole: 'monitor',
      templateIds: [tpl],
      settings: { staffSignIn: true, roleWithoutSignIn: 'desk' } as never,
    });
    const staff = await kit.staff('manager');
    const { run } = await import('../../platform/db.ts');
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ? WHERE id = ?',
      [staff.id, kit.clock.now(), staff.id, kit.clock.now(), monitor.id],
    );
    for (const [path, body] of [
      ['/mark-out', { idempotencyKey: key(), passId: p.id, place }],
      ['/overrides', { idempotencyKey: key(), overrideOf: 'x' }],
      ['/sign-out', {}],
      ['/roll-call', {}],
      ['/staff/pin', {}],
    ] as const) {
      const res = await kit.post(monitor.headers, path, body);
      expect(res.status, path).toBe(403);
      expect(await res.text(), path).toContain('SCREEN_ONLY');
    }
    const list = await kit.get(monitor.headers, '/live/inside');
    expect(list.status).toBe(403);
    expect(await list.text()).toContain('SCREEN_ONLY');
    const signedIn = await station([tpl], [pool.id], { signedIn: true });
    expect((await kit.get(signedIn.headers, '/live/inside')).status).toBe(200);
  });

  it('a customer screen reaches only the three screen-act routes', async () => {
    const screen = await kit.scanner({ deviceRole: 'customer', templateIds: [tpl] });
    for (const [path, body] of [
      ['/actions', {}],
      ['/lookup', { q: 'an' }],
      ['/mark-out', {}],
      ['/overrides', {}],
      ['/sign-out', {}],
      ['/roll-call', {}],
      ['/staff/pin', {}],
      ['/staff/badge', {}],
    ] as const) {
      const res = await kit.post(screen.headers, path, body);
      expect(res.status, path).toBe(403);
      expect(await res.text(), path).toContain('SCREEN_ONLY');
    }
    // the screen-act routes pass the device gate: a bad body is a 422, not SCREEN_ONLY
    for (const path of ['/screen/act/read', '/screen/act/pin', '/screen/act']) {
      const res = await kit.post(screen.headers, path, {});
      expect(res.status, path).toBe(422);
    }
  });

  it('every other scan route refuses a customer screen', async () => {
    const screen = await kit.scanner({ deviceRole: 'customer', templateIds: [tpl] });
    const routes = createApp({ stores: fakeAuth().stores })
      .routes.filter((r) => r.method !== 'ALL' && r.path.startsWith('/api/v1/scan/'))
      .map((r) => `${r.method} ${r.path.slice('/api/v1/scan'.length).replace(/:[^/]+/g, 'x')}`);
    const seen: string[] = [];
    for (const route of [...new Set(routes)]) {
      const [method, path] = route.split(' ') as [string, string];
      // The three screen acts, and pairing itself (a screen unpairs itself; /unpair ends its token).
      if (path.startsWith('/screen/act') || ['/pair', '/pair/preview', '/unpair'].includes(path))
        continue;
      const res =
        method === 'GET'
          ? await kit.get(screen.headers, path)
          : await kit.post(screen.headers, path, {});
      if (res.status === 403 && (await res.text()).includes('SCREEN_ONLY')) continue;
      seen.push(route);
    }
    // Routes that take a screen (or answer it with their own gate) by design; a new route must join this list on purpose.
    expect(seen).toEqual(SCREEN_REACHABLE);
  });

  it('refuses valid kiosk staff profile requests from a customer screen', async () => {
    const screen = await kit.scanner({ deviceRole: 'customer', templateIds: [tpl] });
    const id = key();
    const base = { caseId: id, presentationId: id, expectedRevision: 1, idempotencyKey: key() };
    const card = { ...base, evidence: { kind: 'basic', uid: '01020304' } };
    const cases = [
      ['/profile-attempt/action', { attemptId: id }],
      ['/profile-desk/challenge', { attemptId: id, idempotencyKey: key() }],
      ['/profile-desk/open', { challengeId: id, idempotencyKey: key(), presentation: id }],
      ['/profile-desk/resolve', { ...base, choice: { action: 'reset', reason: 'reconsider' } }],
      ['/profile-desk/challenge/cancel', { challengeId: id, idempotencyKey: key() }],
      ['/profile-desk/cancel', base],
      ['/profile-desk/admit', { caseId: id, continuation: id, idempotencyKey: key() }],
      ['/profile-desk/card-only/preview', card],
      [
        '/profile-desk/card-only/save',
        { ...card, presentation: id, values: {}, volunteered: true },
      ],
      ['/profile-desk/card-only/view', { ...card, presentation: id }],
      [
        '/profile-desk/card-only/outcome',
        { receiptId: id, outcome: 'matched', idempotencyKey: key() },
      ],
    ] as const;
    for (const [path, body] of cases) {
      const res = await kit.post(screen.headers, `/kiosk/staff${path}`, body);
      expect(res.status, path).toBe(403);
      expect(await res.text(), path).toContain('KIOSK_ONLY');
    }
  });
});
