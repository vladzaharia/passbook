import { describe, expect, it, vi } from 'vitest';
import { makeOrg, makeScanStaff, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { bump } from '../../platform/counters.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { STAFF_JOIN_PER_IP } from './staff-link-join.ts';
import { setupStaffLinkKit } from './staff-link-test-fixtures.ts';

const code = async (res: Response) => ((await res.json()) as { code: string }).code;
const live = (k: Awaited<ReturnType<typeof setupStaffLinkKit>>) =>
  all<{ id: string; token_hash: string; device_role: string }>(
    k.kit.env.DB,
    `SELECT s.id, s.token_hash, s.device_role FROM scanners s JOIN scanning_devices d ON d.scanner_id = s.id
     WHERE d.session_id = ? AND s.revoked_at IS NULL`,
    [k.sessionId],
  );

describe('refusals', () => {
  it('answers one 404 body for every outsider case, and logs a stable code without the person', async () => {
    const k = await setupStaffLinkKit();
    const db = k.kit.env.DB;
    const seed = await k.kit.scanner();
    const make = async (orgId: string, over: string, mode?: string) => {
      const id = k.kit.fx.ids.id();
      await run(
        db,
        `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at)
         SELECT ?, ?, COALESCE(?, mode), 'Door', 'active', json_set(settings, '$.staffSignIn', json('true')), time_zone, 1, 1 FROM scanners WHERE id = ?`,
        [id, orgId, mode ?? null, seed.id],
      );
      if (over) await run(db, `UPDATE scanning_sessions SET ${over} WHERE id = ?`, [id]);
      return id;
    };
    const personal = await makeOrg(k.kit.fx, { personalUserId: k.user.id });
    const sandbox = await makeOrg(k.kit.fx, { kind: 'developer' });
    const cases = [
      `${k.sessionId.slice(0, -1)}${k.sessionId.endsWith('0') ? '1' : '0'}`,
      await make(k.kit.org.id, "status = 'ended', archived_at = 5"),
      await make(k.kit.org.id, 'deleted_at = 5'),
      await make(personal.id, ''),
      await make(sandbox.id, '', 'test'),
    ];
    for (const org of [personal, sandbox]) {
      const row = await makeScanStaff(k.kit.fx, { orgId: org.id });
      await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [k.user.id, row.id]);
    }
    const stranger = await makeSession(k.kit.fx, { userId: (await makeUser(k.kit.fx)).id });
    const seen: string[] = [];
    const spy = vi.spyOn(console, 'info').mockImplementation((l) => void seen.push(String(l)));
    const bodies: string[] = [];
    try {
      for (const sessionId of cases) {
        const res = await k.call('POST', '/scanning-sessions/join-staff', k.login.headers, {
          sessionId,
          deviceKey: crypto.randomUUID(),
        });
        expect(res.status).toBe(404);
        bodies.push(await res.text());
      }
      const res = await k.call('POST', '/scanning-sessions/join-staff', stranger.headers, {
        sessionId: k.sessionId,
        deviceKey: crypto.randomUUID(),
      });
      bodies.push(await res.text());
    } finally {
      spy.mockRestore();
    }
    const strip = (b: string) => {
      const o = JSON.parse(b) as Record<string, unknown>;
      for (const key of ['instance', 'traceId', 'requestId']) delete o[key];
      return o;
    };
    for (const b of bodies) expect(strip(b)).toEqual(strip(bodies[0] ?? ''));
    const refused = seen.filter((l) => l.includes('scan.staff_join.refused'));
    expect(refused.length).toBe(bodies.length);
    for (const l of refused) {
      expect(l).toContain('SCAN_STAFF_LINK_NONE');
      expect(l).not.toContain(k.user.id);
      expect(l).not.toContain(k.login.cookieValue);
    }
  });

  it('refuses at the per-address limit before looking anything up', async () => {
    const k = await setupStaffLinkKit();
    const now = k.kit.clock.now();
    const window = now - (now % 3_600_000);
    await bump(
      k.kit.env.DB,
      `scan:staffjoin:ip:${ipPrefix('203.0.113.9')}`,
      window,
      STAFF_JOIN_PER_IP,
    );
    const res = await k.call(
      'POST',
      '/scanning-sessions/join-staff',
      { ...k.login.headers, 'cf-connecting-ip': '203.0.113.77' },
      { sessionId: k.sessionId, deviceKey: crypto.randomUUID() },
    );
    expect(res.status).toBe(429);
    expect(await live(k)).toHaveLength(0);
  });

  it('refuses a first join over the plan device limit', async () => {
    const k = await setupStaffLinkKit();
    await k.kit.scanner();
    await run(
      k.kit.env.DB,
      `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, expires_at, updated_at)
       VALUES (?, 'scanning.devices', '1', NULL, 1)`,
      [k.kit.org.id],
    );
    const res = await k.join();
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await live(k)).toHaveLength(0);
  });

  it('lets an app session use the two staff routes and nothing else', async () => {
    const k = await setupStaffLinkKit();
    const app = await makeSession(k.kit.fx, { userId: k.user.id });
    await run(k.kit.env.DB, "UPDATE sessions SET client = 'app' WHERE id_hash = ?", [
      await sha256Hex(app.cookieValue),
    ]);
    expect((await k.call('GET', '/scan/me/access', app.headers)).status).toBe(200);
    for (const path of [`/passes?orgId=${k.kit.org.id}`, `/api-keys?orgId=${k.kit.org.id}`]) {
      const res = await k.call('GET', path, app.headers);
      expect([path, res.status]).toEqual([path, 403]);
    }
    expect((await k.join(undefined, app.headers)).status).toBe(200);
  });

  it('refuses an email-link session on the access list', async () => {
    const k = await setupStaffLinkKit();
    const mail = await makeSession(k.kit.fx, { userId: k.user.id, amr: 'magic_link' });
    const res = await k.call('GET', '/scan/me/access', mail.headers);
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('IDP_SIGN_IN_REQUIRED');
  });
});

describe('devices', () => {
  it('leaves a device switched to kiosk alone and refuses the rejoin', async () => {
    const k = await setupStaffLinkKit();
    expect((await k.join()).status).toBe(200);
    const [a] = await live(k);
    await run(k.kit.env.DB, "UPDATE scanners SET device_role = 'kiosk' WHERE id = ?", [a?.id]);
    const res = await k.join();
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('SCAN_STAFF_DEVICE_EXISTS');
    const [b] = await live(k);
    expect(b).toMatchObject({ id: a?.id, token_hash: a?.token_hash, device_role: 'kiosk' });
  });

  it('lets an org at its device limit rejoin, and refuses one over it', async () => {
    const k = await setupStaffLinkKit();
    expect((await k.join()).status).toBe(200);
    const total = await first<{ n: number }>(
      k.kit.env.DB,
      'SELECT COUNT(*) AS n FROM scanners WHERE org_id = ? AND revoked_at IS NULL',
      [k.kit.org.id],
    );
    const set = (v: number) =>
      run(
        k.kit.env.DB,
        `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, expires_at, updated_at)
         VALUES (?, 'scanning.devices', ?, NULL, 1)`,
        [k.kit.org.id, String(v)],
      );
    await set(total?.n ?? 1);
    expect((await k.join()).status).toBe(200);
    await set((total?.n ?? 1) - 1);
    expect((await k.join()).status).toBeGreaterThanOrEqual(400);
  });

  it('keeps one device when two first joins race', async () => {
    const k = await setupStaffLinkKit();
    const results = await Promise.all([k.join(), k.join()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = results.find((r) => r.status === 409);
    expect(loser && (await code(loser))).toBe('SCAN_STAFF_DEVICE_EXISTS');
    expect(await live(k)).toHaveLength(1);
  });
});

describe('the commit-time fence', () => {
  it.each([
    ['unlinked', 'UPDATE scan_staff SET user_id = NULL WHERE id = ?'],
    ['disabled', 'UPDATE scan_staff SET disabled_at = 5 WHERE id = ?'],
    ['bumped', 'UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE id = ?'],
  ])(
    'answers the uniform 404 and mints nothing when the link is %s before commit',
    async (_n, sql) => {
      const k = await setupStaffLinkKit();
      const real = k.kit.env.DB;
      let fired = false;
      const racing = new Proxy(real, {
        get(target, prop) {
          if (prop === 'batch')
            return async (statements: D1PreparedStatement[]) => {
              if (!fired) {
                fired = true;
                await run(real, sql, [k.staff.id]);
              }
              return target.batch(statements);
            };
          const v = Reflect.get(target, prop, target);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      const res = await k.join({ ...k.kit.env, DB: racing });
      expect(fired).toBe(true);
      expect(res.status).toBe(404);
      expect(await code(res)).toBe('SCAN_STAFF_LINK_NONE');
      expect(await live(k)).toHaveLength(0);
      const minted = await first<{ n: number }>(
        real,
        "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'scanner.staff_link_join' AND org_id = ?",
        [k.kit.org.id],
      );
      expect(minted?.n).toBe(0);
    },
  );
});
