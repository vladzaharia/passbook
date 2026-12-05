import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { resetGuardCache } from './guard-cache.ts';
import {
  CHECK_IN,
  kit,
  request,
  sessionWithDevice,
  setupScanningAuthorityFixture,
} from './scanning-authority-test-fixtures.ts';
import { key } from './test-kit.ts';

type Hdrs = Record<string, string>;
type Paired = Awaited<ReturnType<typeof sessionWithDevice>>;
let templateId: string;
let eventId: string;

beforeAll(async () => {
  await setupScanningAuthorityFixture();
  templateId = await kit.scanTemplate('Rotation', { actions: [CHECK_IN] });
  eventId = (await kit.event({ templateIds: [templateId] })).id;
});
beforeEach(resetGuardCache);

const scannerOf = async (p: Paired) =>
  (
    await first<{ scanner_id: string }>(
      kit.env.DB,
      'SELECT scanner_id FROM scanning_devices WHERE session_id = ?',
      [p.session.id],
    )
  )?.scanner_id ?? '';

const code = async (res: Response) =>
  res.status === 200 ? 'OK' : (((await res.json()) as { code?: string }).code ?? res.status);

/** Every guarded route the review named: holder data, writes and the session read. */
const ROUTES: [string, (h: Hdrs) => Response | Promise<Response>][] = [
  ['lookup', (h) => request('POST', '/scan/lookup', { q: 'a' }, h)],
  ['undo', (h) => request('POST', '/scan/scans/nope/undo', { idempotencyKey: key() }, h)],
  ['tag bind', (h) => request('POST', '/scan/tags/bind', {}, h)],
  ['help', (h) => request('GET', '/scan/help', undefined, h)],
  ['session', (h) => request('GET', '/scan/session', undefined, h)],
  ['roster', (h) => request('GET', '/scan/roster', undefined, h)],
];

const bodyOf = (text: string) => text.replace(/"requestId":"[^"]*"/, '');

async function warm(h: Hdrs) {
  expect((await request('GET', '/scan/session', undefined, h)).status).toBe(200);
  expect((await request('GET', '/scan/session', undefined, h)).status).toBe(200);
}

describe('a replaced credential never passes on a warm entry (H1)', () => {
  it.each(ROUTES)('after the token is replaced, the old token is 401 on %s', async (_n, call) => {
    const p = await sessionWithDevice({ eventId }, 'phone');
    await warm(p.headers);
    const id = await scannerOf(p);
    const token = `wls_${key()
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 8)}_${'N'.repeat(43)}`;
    await run(
      kit.env.DB,
      `UPDATE scanners SET token_prefix = ?, token_hash = ?, csrf_secret = 'rotated-secret', revoked_at = NULL
       WHERE id = ?`,
      [token.slice(4, 12), await sha256Hex(token), id],
    );
    expect(await code(await call(p.headers))).toBe('SCANNER_UNAUTHENTICATED');
    const fresh = {
      ...p.headers,
      cookie: `__Host-wallet_scan=${token}`,
      'x-csrf-token': 'rotated-secret',
    };
    expect((await request('GET', '/scan/session', undefined, fresh)).status).toBe(200);
    expect((await request('POST', '/scan/lookup', { q: 'a' }, fresh)).status).toBe(200);
  });

  it.each(ROUTES)(
    'after a revoke and a restarted pairing, the old token is 401 on %s',
    async (_n, call) => {
      const p = await sessionWithDevice({ eventId }, 'phone');
      await warm(p.headers);
      const id = await scannerOf(p);
      await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
        kit.clock.now(),
        id,
      ]);
      await run(
        kit.env.DB,
        `UPDATE scanners SET token_prefix = NULL, token_hash = NULL, csrf_secret = NULL, revoked_at = NULL,
         paired_at = NULL WHERE id = ?`,
        [id],
      );
      expect(await code(await call(p.headers))).toBe('SCANNER_UNAUTHENTICATED');
    },
  );

  it('a new CSRF secret on the same token is the one the check uses', async () => {
    const p = await sessionWithDevice({ eventId }, 'phone');
    await warm(p.headers);
    await run(kit.env.DB, "UPDATE scanners SET csrf_secret = 'next-secret' WHERE id = ?", [
      await scannerOf(p),
    ]);
    const stale = await request('POST', '/scan/lookup', { q: 'a' }, p.headers);
    expect(stale.status).not.toBe(200);
    const next = { ...p.headers, 'x-csrf-token': 'next-secret' };
    expect((await request('POST', '/scan/lookup', { q: 'a' }, next)).status).toBe(200);
  });
});

describe('a session or event change within the TTL reads as a cold request (M1)', () => {
  const mutations: [string, (p: Paired) => Promise<unknown>][] = [
    [
      'session config',
      (p) =>
        run(kit.env.DB, 'UPDATE scanning_sessions SET remote_approvals = 0 WHERE id = ?', [
          p.session.id,
        ]),
    ],
    [
      'session paused',
      (p) =>
        run(kit.env.DB, "UPDATE scanning_sessions SET status = 'paused' WHERE id = ?", [
          p.session.id,
        ]),
    ],
    [
      'session updated_at',
      (p) =>
        run(kit.env.DB, 'UPDATE scanning_sessions SET updated_at = updated_at + 1 WHERE id = ?', [
          p.session.id,
        ]),
    ],
    [
      'event config',
      () => run(kit.env.DB, 'UPDATE scan_events SET capacity = 77 WHERE id = ?', [eventId]),
    ],
    [
      'event archived',
      () =>
        run(kit.env.DB, 'UPDATE scan_events SET archived_at = ? WHERE id = ?', [
          kit.clock.now(),
          eventId,
        ]),
    ],
  ];
  const READS: [string, (h: Hdrs) => Response | Promise<Response>][] = [
    ...ROUTES,
    ['roll-call', (h) => request('GET', '/scan/roll-call', undefined, h)],
    [
      'kiosk lookup',
      (h) => request('POST', '/scan/kiosk/lookup', { kind: 'email', value: 'a@b.co' }, h),
    ],
  ];

  for (const [name, mutate] of mutations)
    it(`${name}: the next request answers as a cold one, never a run of 409s`, async () => {
      for (const [route, call] of READS) {
        const p = await sessionWithDevice({ eventId }, 'phone');
        await warm(p.headers);
        await mutate(p);
        const warmRes = await call(p.headers);
        const warmBody = { status: warmRes.status, body: bodyOf(await warmRes.text()) };
        resetGuardCache();
        const coldRes = await call(p.headers);
        const cold = { status: coldRes.status, body: bodyOf(await coldRes.text()) };
        expect(warmBody, `${route} after ${name}`).toEqual(cold);
        // A second request is not a refusal the entry keeps making.
        const again = await call(p.headers);
        expect(
          { status: again.status, body: bodyOf(await again.text()) },
          `${route} again`,
        ).toEqual(cold);
        // Restore for the next route.
        await run(kit.env.DB, "UPDATE scanning_sessions SET status = 'active' WHERE id = ?", [
          p.session.id,
        ]);
        await run(kit.env.DB, 'UPDATE scan_events SET archived_at = NULL WHERE id = ?', [eventId]);
      }
    });

  // A tombstone is final, so these run on their own sessions, not in the restore loop above.
  it.each([
    ['archived', 'archived_at'],
    ['deleted', 'deleted_at'],
  ])('a session %s after the cache warmed is refused as a cold request is', async (_n, col) => {
    for (const [route, call] of READS.filter(([r]) => ['session', 'lookup'].includes(r))) {
      const p = await sessionWithDevice({ eventId }, 'phone');
      // Archiving needs an ended session; end it first and warm after, so only the tombstone changes.
      if (col === 'archived_at') {
        await run(kit.env.DB, "UPDATE scanning_sessions SET status = 'ended' WHERE id = ?", [
          p.session.id,
        ]);
        await call(p.headers);
        await call(p.headers);
      } else await warm(p.headers);
      await run(kit.env.DB, `UPDATE scanning_sessions SET ${col} = ? WHERE id = ?`, [
        kit.clock.now(),
        p.session.id,
      ]);
      const res = await call(p.headers);
      const warmed = { status: res.status, body: bodyOf(await res.text()) };
      resetGuardCache();
      const coldRes = await call(p.headers);
      const cold = { status: coldRes.status, body: bodyOf(await coldRes.text()) };
      expect(warmed, route).toEqual(cold);
      if (route === 'lookup') expect(cold.status).toBe(403);
    }
  });
});
