import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { setDevicePaused } from './device-pause.ts';
import type { ScanActor } from './guard.ts';
import { kit, makeHelpSession, setupActionFixture } from './help-raise-test-fixtures.ts';

const rings = vi.hoisted(() => [] as { scannerId?: string; body: object }[]);
vi.mock('./live.ts', async (orig) => ({
  ...(await orig<typeof import('./live.ts')>()),
  scanHub: () => ({
    toDevice: async (input: { scannerId?: string }, body: object) => {
      rings.push({ scannerId: input.scannerId, body });
      return 1;
    },
    connected: async () => [],
  }),
}));

const afterRead = vi.hoisted(() => ({ run: null as null | (() => Promise<void>) }));
vi.mock('./repo-device-pause.ts', async (orig) => {
  const real = await orig<typeof import('./repo-device-pause.ts')>();
  return {
    ...real,
    pausedAtOf: async (...args: Parameters<typeof real.pausedAtOf>) => {
      const value = await real.pausedAtOf(...args);
      const hook = afterRead.run;
      afterRead.run = null;
      await hook?.();
      return value;
    },
  };
});

beforeAll(setupActionFixture);

/** A session with a manager's device, a kiosk and a staffed handheld; and a stranger's session. */
async function world(role: 'manager' | 'desk' | 'door' = 'manager') {
  const s = await makeHelpSession({ staffRole: role });
  const kiosk = await s.device('kiosk');
  const staffed = await s.device('scan');
  await s.bind(staffed, 'desk');
  const other = await makeHelpSession({ staffRole: 'manager' });
  const post = (h: Record<string, string>, id: string, verb: 'pause' | 'resume') =>
    kit.post(h, `/devices/${id}/${verb}`, {});
  return { s, kiosk, staffed, other, post };
}

const pausedAt = async (id: string) =>
  (
    await first<{ p: number | null }>(
      kit.env.DB,
      'SELECT paused_at AS p FROM scanners WHERE id = ?',
      [id],
    )
  )?.p;
const audit = (action: string, targetId: string) =>
  all<{ detail: string }>(
    kit.env.DB,
    'SELECT detail FROM audit_log WHERE action = ? AND target_id = ?',
    [action, targetId],
  );
const code = async (res: Response) => ((await res.json()) as { code?: string }).code;

describe('remote kiosk pause and resume (D26)', () => {
  it('pauses a kiosk, audits both devices, rings only it, and resumes', async () => {
    const w = await world();
    rings.length = 0;
    const res = await w.post(w.s.first.headers, w.kiosk.id, 'pause');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ scannerId: w.kiosk.id, paused: true, at: kit.clock.now() });
    expect(await pausedAt(w.kiosk.id)).toBe(kit.clock.now());
    expect(rings).toEqual([{ scannerId: w.kiosk.id, body: { paused: true } }]);
    const [row] = await audit('scan.device.pause', w.kiosk.id);
    expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({
      actorScannerId: w.s.first.id,
      actorStaffId: w.s.staff.id,
      targetScannerId: w.kiosk.id,
      status: 'paused',
    });
    kit.clock.advance(60_000);
    const back = await w.post(w.s.first.headers, w.kiosk.id, 'resume');
    expect(back.status).toBe(200);
    expect(await pausedAt(w.kiosk.id)).toBeNull();
    expect(rings.at(-1)).toEqual({ scannerId: w.kiosk.id, body: { paused: false } });
    expect(await audit('scan.device.resume', w.kiosk.id)).toHaveLength(1);
  });

  it('records the pauser by role, and the session read names it until resumed', async () => {
    const w = await world();
    const real =
      await vi.importActual<typeof import('./repo-device-pause.ts')>('./repo-device-pause.ts');
    const by = () => real.pausedByOf(kit.env.DB, kit.org.id, 'live', w.kiosk.id);
    expect(await by()).toBeNull();
    await w.post(w.s.first.headers, w.kiosk.id, 'pause');
    expect(await by()).toBe('manager');
    const screen = await w.s.device('customer');
    const read = async () => {
      const res = await kit.get(screen.headers, '/session');
      expect(res.status, await res.clone().text()).toBe(200);
      return ((await res.json()) as { pausedBy?: string }).pausedBy;
    };
    expect(await read()).toBeUndefined();
    await run(kit.env.DB, "UPDATE scanners SET paused_at = 1, paused_by = 'desk' WHERE id = ?", [
      screen.id,
    ]);
    expect(await read()).toBe('desk');
    await run(kit.env.DB, "UPDATE scanners SET paused_by = 'Sam' WHERE id = ?", [screen.id]);
    expect(await read()).toBeUndefined();
    kit.clock.advance(60_000);
    await w.post(w.s.first.headers, w.kiosk.id, 'resume');
    expect(await by()).toBeNull();
  });

  it('is a no-op the second time: one audit row, one ring', async () => {
    const w = await world();
    rings.length = 0;
    expect((await w.post(w.s.first.headers, w.kiosk.id, 'pause')).status).toBe(200);
    expect((await w.post(w.s.first.headers, w.kiosk.id, 'pause')).status).toBe(200);
    expect(await audit('scan.device.pause', w.kiosk.id)).toHaveLength(1);
    expect(rings).toHaveLength(1);
  });

  it('refuses a staffed scanner with REACH_FORBIDDEN and writes nothing', async () => {
    const w = await world();
    const res = await w.post(w.s.first.headers, w.staffed.id, 'pause');
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('REACH_FORBIDDEN');
    expect(await pausedAt(w.staffed.id)).toBeNull();
    expect(await audit('scan.device.pause', w.staffed.id)).toHaveLength(0);
  });

  it('refuses a Desk and a Door with REACH_FORBIDDEN', async () => {
    for (const role of ['desk', 'door'] as const) {
      const w = await world(role);
      const res = await w.post(w.s.first.headers, w.kiosk.id, 'pause');
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('REACH_FORBIDDEN');
      expect(await pausedAt(w.kiosk.id)).toBeNull();
    }
  });

  it('needs a PIN from the last 2 min on a Shared device, else REACH_CONFIRM_REQUIRED, for pause and resume', async () => {
    const w = await world();
    kit.clock.advance(3 * 60_000);
    const stale = await w.post(w.s.first.headers, w.kiosk.id, 'pause');
    expect(stale.status).toBe(401);
    expect(await code(stale)).toBe('REACH_CONFIRM_REQUIRED');
    expect(await pausedAt(w.kiosk.id)).toBeNull();
    expect(await audit('scan.device.pause', w.kiosk.id)).toHaveLength(0);
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_confirmed_at = ?, staff_seen_at = ? WHERE id = ?',
      [kit.clock.now(), kit.clock.now(), w.s.first.id],
    );
    expect((await w.post(w.s.first.headers, w.kiosk.id, 'pause')).status).toBe(200);
    kit.clock.advance(3 * 60_000);
    await run(kit.env.DB, 'UPDATE scanners SET staff_seen_at = ? WHERE id = ?', [
      kit.clock.now(),
      w.s.first.id,
    ]);
    const resume = await w.post(w.s.first.headers, w.kiosk.id, 'resume');
    expect(resume.status).toBe(401);
    expect(await code(resume)).toBe('REACH_CONFIRM_REQUIRED');
    expect(await pausedAt(w.kiosk.id)).not.toBeNull();
  });

  it('answers a kiosk of another session, org or mode as not found', async () => {
    const w = await world();
    expect((await w.post(w.other.first.headers, w.kiosk.id, 'pause')).status).toBe(404);
    const test = await makeHelpSession({ staffRole: 'manager', mode: 'test' });
    expect((await w.post(test.first.headers, w.kiosk.id, 'pause')).status).toBe(404);
    expect((await w.post(w.s.first.headers, 'nope', 'pause')).status).toBe(404);
    expect(await pausedAt(w.kiosk.id)).toBeNull();
  });

  it('only a staff device answers: a till key or a kiosk is not a responder', async () => {
    const w = await world();
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    for (const actor of [
      { scanner: { id: 's1', deviceRole: 'scan' }, apiKeyId: 'key-1' },
      { scanner: { id: 'k1', deviceRole: 'kiosk' }, principal: 'scanner' },
    ])
      await expect(
        setDevicePaused(ctx, actor as unknown as ScanActor, w.kiosk.id, true),
      ).rejects.toMatchObject({ code: 'HELP_RESPONDER_DEVICE' });
    expect(await pausedAt(w.kiosk.id)).toBeNull();
  });

  it('is not an admin web session’s route', async () => {
    const w = await world();
    const res = await w.post(kit.admin(), w.kiosk.id, 'pause');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await pausedAt(w.kiosk.id)).toBeNull();
  });

  it('rolls the pause back when its audit row cannot be written', async () => {
    const w = await world();
    await run(
      kit.env.DB,
      `CREATE TRIGGER fail_pause_audit BEFORE INSERT ON audit_log WHEN NEW.action = 'scan.device.pause'
       BEGIN SELECT RAISE(ABORT, 'audit down'); END`,
    );
    try {
      expect((await w.post(w.s.first.headers, w.kiosk.id, 'pause')).status).toBeGreaterThanOrEqual(
        400,
      );
    } finally {
      await run(kit.env.DB, 'DROP TRIGGER fail_pause_audit');
    }
    expect(await pausedAt(w.kiosk.id)).toBeNull();
  });
});

describe('pause commit races and scoping', () => {
  it('a kiosk revoked between the read and the commit is refused and not paused', async () => {
    const w = await world();
    afterRead.run = async () => {
      await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
        kit.clock.now(),
        w.kiosk.id,
      ]);
    };
    const res = await w.post(w.s.first.headers, w.kiosk.id, 'pause');
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('SCAN_DEVICE_CHANGED');
    expect(await pausedAt(w.kiosk.id)).toBeNull();
  });

  it('a kiosk moved to another session between the read and the commit is not paused', async () => {
    const w = await world();
    afterRead.run = async () => {
      await run(kit.env.DB, 'UPDATE scanning_devices SET session_id = ? WHERE scanner_id = ?', [
        w.other.sessionId,
        w.kiosk.id,
      ]);
    };
    const res = await w.post(w.s.first.headers, w.kiosk.id, 'pause');
    expect(res.status).toBe(409);
    expect(await pausedAt(w.kiosk.id)).toBeNull();
  });

  it('a concurrent pause makes the second one a no-op, not a conflict', async () => {
    const w = await world();
    const at = kit.clock.now() - 5;
    afterRead.run = async () => {
      await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [at, w.kiosk.id]);
    };
    const res = await w.post(w.s.first.headers, w.kiosk.id, 'pause');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scannerId: w.kiosk.id, paused: true, at });
    expect(await audit('scan.device.pause', w.kiosk.id)).toHaveLength(0);
  });

  it('pausedAtOf reads only inside its org and mode', async () => {
    const w = await world();
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = 9 WHERE id = ?', [w.kiosk.id]);
    const real =
      await vi.importActual<typeof import('./repo-device-pause.ts')>('./repo-device-pause.ts');
    expect(await real.pausedAtOf(kit.env.DB, kit.org.id, 'live', w.kiosk.id)).toBe(9);
    expect(await real.pausedAtOf(kit.env.DB, 'other-org', 'live', w.kiosk.id)).toBeNull();
    expect(await real.pausedAtOf(kit.env.DB, kit.org.id, 'test', w.kiosk.id)).toBeNull();
  });
});
