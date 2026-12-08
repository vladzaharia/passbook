import { beforeEach, describe, expect, it } from 'vitest';
import {
  fakeAuth,
  makeOrg,
  makeSession,
  makeUser,
  type SessionFixture,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSessionStore, revokeAllForUser } from '../auth/sessions.ts';
import { createScannerStore } from './auth-store.ts';
import { STAFF_JOIN_PER_USER } from './staff-link-join.ts';
import { ORIGIN, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let sessionId: string;
let staffId: string;
let user: Awaited<ReturnType<typeof makeUser>>;
let login: SessionFixture;
let fake: ReturnType<typeof fakeAuth>;

const send = (path: string, body?: unknown, headers: Record<string, string> = login.headers) =>
  Promise.resolve(
    app.request(
      `${ORIGIN}/api/v1${path}`,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...headers,
          origin: ORIGIN,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      kit.env,
    ),
  );
const join = (over: Record<string, unknown> = {}, headers?: Record<string, string>) =>
  send(
    '/scanning-sessions/join-staff',
    { sessionId, deviceKey: crypto.randomUUID(), ...over },
    headers,
  );
const code = async (res: Response) => ((await res.json()) as { code: string }).code;

async function newSession(orgId: string, status = 'active') {
  const id = kit.fx.ids.id();
  const seed = await kit.scanner();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at)
     SELECT ?, ?, mode, 'Door', ?, json_set(settings, '$.staffSignIn', json('true')), time_zone, 1, 1 FROM scanners WHERE id = ?`,
    [id, orgId, status, seed.id],
  );
  return id;
}

beforeEach(async () => {
  kit = await setupScanKit();
  fake = fakeAuth(ORIGIN);
  app = createApp({
    stores: {
      ...fake.stores,
      sessions: createSessionStore(kit.env, kit.clock),
      scanners: createScannerStore(kit.env, kit.clock),
    },
    clock: kit.clock,
  });
  user = await makeUser(kit.fx);
  login = await makeSession(kit.fx, { userId: user.id });
  const staff = await kit.staff('door');
  staffId = staff.id;
  await run(kit.env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staffId]);
  sessionId = await newSession(kit.org.id);
});

describe('joining as linked staff', () => {
  it('mints a bound scan device, sets the scanner cookie and audits it', async () => {
    const res = await join();
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('=');
    const device = await first<{ scanner_id: string; staff_user_id: string }>(
      kit.env.DB,
      'SELECT scanner_id, staff_user_id FROM scanning_devices WHERE session_id = ?',
      [sessionId],
    );
    expect(device?.staff_user_id).toBe(user.id);
    const scanner = await first<{ staff_id: string; staff_via: string; revoked_at: number | null }>(
      kit.env.DB,
      'SELECT staff_id, staff_via, revoked_at FROM scanners WHERE id = ?',
      [device?.scanner_id],
    );
    expect(scanner).toMatchObject({ staff_id: staffId, staff_via: 'link', revoked_at: null });
    const audit = await all<{ action: string }>(
      kit.env.DB,
      "SELECT action FROM audit_log WHERE action = 'scanner.staff_link_join'",
    );
    expect(audit).toHaveLength(1);
  });

  it('reuses the person device on a rejoin, with a new credential', async () => {
    expect((await join()).status).toBe(200);
    const read = () =>
      first<{ id: string; token_hash: string }>(
        kit.env.DB,
        `SELECT s.id, s.token_hash FROM scanners s JOIN scanning_devices d ON d.scanner_id = s.id
         WHERE d.session_id = ? AND s.revoked_at IS NULL`,
        [sessionId],
      );
    const a = await read();
    expect((await join()).status).toBe(200);
    const b = await read();
    expect(b?.id).toBe(a?.id);
    expect(b?.token_hash).not.toBe(a?.token_hash);
  });

  it('a rejoin bumps the setup revision, so a save on the old one gets 409', async () => {
    expect((await join()).status).toBe(200);
    const row = () =>
      first<{ id: string; n: number }>(
        kit.env.DB,
        `SELECT s.id, s.setup_revision AS n FROM scanners s JOIN scanning_devices d ON d.scanner_id = s.id
         WHERE d.session_id = ? AND s.revoked_at IS NULL`,
        [sessionId],
      );
    const before = await row();
    expect((await join()).status).toBe(200);
    const after = await row();
    expect(after?.id).toBe(before?.id);
    expect(after?.n).toBe((before?.n ?? 0) + 1);
    fake.bindSessions(kit.env.DB, kit.clock);
    const admin = createApp({
      stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
      clock: kit.clock,
    });
    const stale = await admin.request(
      `${ORIGIN}/api/v1/scan-setups/${before?.id}`,
      {
        method: 'PATCH',
        headers: { ...fake.admin(), 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Stale save', revision: before?.n }),
      },
      kit.env,
    );
    expect(stale.status).toBe(409);
  });

  async function jobOnPersonDevice(): Promise<string> {
    expect((await join()).status).toBe(200);
    const dev = await first<{ id: string }>(
      kit.env.DB,
      `SELECT s.id FROM scanners s JOIN scanning_devices d ON d.scanner_id = s.id
       WHERE d.session_id = ? AND s.revoked_at IS NULL`,
      [sessionId],
    );
    const id = `tj-d15-staff-${crypto.randomUUID()}`;
    await run(
      kit.env.DB,
      `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
         creator_epoch, binding, lock, target_count, created_at)
       SELECT ?, org_id, mode, 'spares', 'pending', id, 'user', 'u', '', '{}', NULL, 'none', 1, 0 FROM scanners WHERE id = ?`,
      [id, dev?.id],
    );
    return id;
  }
  const jobRow = (id: string) =>
    first<{ state: string; error_code: string | null }>(
      kit.env.DB,
      'SELECT state, error_code FROM nfc_tag_jobs WHERE id = ?',
      [id],
    );
  const cancelAudits = async (id: string) =>
    (
      await all(
        kit.env.DB,
        `SELECT 1 FROM audit_log WHERE action = 'tag.job.cancelled' AND target_id = ?`,
        [id],
      )
    ).length;

  it('a rejoin that gives the device a new credential cancels its tag job', async () => {
    const job = await jobOnPersonDevice();
    expect((await join()).status).toBe(200);
    expect(await jobRow(job)).toEqual({ state: 'cancelled', error_code: 'DEVICE_REPAIRED' });
    expect(await cancelAudits(job)).toBe(1);
  });

  it('ending the person sessions cancels the tag job of their linked device', async () => {
    const job = await jobOnPersonDevice();
    await revokeAllForUser(createServiceContext(kit.env), user.id);
    expect(await jobRow(job)).toEqual({ state: 'cancelled', error_code: 'DEVICE_REVOKED' });
    expect(await cancelAudits(job)).toBe(1);
  });

  it('answers the same 404 for no link, an unknown session and another org', async () => {
    const stranger = await makeSession(kit.fx, { userId: (await makeUser(kit.fx)).id });
    const other = await makeOrg(kit.fx);
    const foreign = await newSession(other.id);
    const bodies = [
      await join({}, stranger.headers),
      await join({ sessionId: kit.fx.ids.id() }),
      await join({ sessionId: foreign }),
    ];
    for (const r of bodies) expect(r.status).toBe(404);
    expect(await Promise.all(bodies.map(code))).toEqual(Array(3).fill('SCAN_STAFF_LINK_NONE'));
  });

  it('refuses an email-link sign-in', async () => {
    const mail = await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' });
    const res = await join({}, mail.headers);
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('IDP_SIGN_IN_REQUIRED');
  });

  it('refuses a paused session and a disabled link', async () => {
    const paused = await newSession(kit.org.id, 'paused');
    const res = await join({ sessionId: paused });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('SCANNING_SESSION_PAUSED');
    await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = 5 WHERE id = ?', [staffId]);
    expect((await join()).status).toBe(404);
  });

  it('refuses a session without staff sign-in', async () => {
    await run(
      kit.env.DB,
      "UPDATE scanning_sessions SET settings = json_set(settings, '$.staffSignIn', json('false')) WHERE id = ?",
      [sessionId],
    );
    const res = await join();
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('SCAN_STAFF_SIGN_IN_OFF');
  });

  it('rate limits per person', async () => {
    let last = 0;
    for (let i = 0; i <= STAFF_JOIN_PER_USER; i++)
      last = (await join({ sessionId: 'nope' })).status;
    expect(last).toBe(429);
  });
});

describe('what a staff-only person can reach', () => {
  it('lists their linked orgs and sessions, and nothing else', async () => {
    const res = await send('/scan/me/access');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      orgs: { orgId: string; staffId: string; sessions: { id: string }[] }[];
    };
    expect(body.orgs).toHaveLength(1);
    expect(body.orgs[0]).toMatchObject({ orgId: kit.org.id, staffId });
    expect(body.orgs[0]?.sessions.map((s) => s.id)).toEqual([sessionId]);
    await run(kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [kit.org.id]);
    expect(((await (await send('/scan/me/access')).json()) as { orgs: unknown[] }).orgs).toEqual(
      [],
    );
  });

  it.each([
    ['GET', (o: string) => `/orgs/${o}`],
    ['GET', () => '/scanning-sessions'],
    ['GET', (o: string) => `/passes?orgId=${o}`],
    ['GET', (o: string) => `/api-keys?orgId=${o}`],
  ])('refuses %s %#', async (_m, path) => {
    const res = await send(path(kit.org.id));
    if (res.status === 200) expect(await res.json()).toMatchObject({ items: [] });
    else expect([401, 403, 404]).toContain(res.status);
  });
});
