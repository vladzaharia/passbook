import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/factories.ts';
import { all, first, run } from '../../platform/db.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { makeHelpSession } from './help-raise-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

const rings = vi.hoisted(() => [] as { scannerId?: string; body: object }[]);
vi.mock('./live.ts', async (orig) => ({
  ...(await orig<typeof import('./live.ts')>()),
  scanHub: () => ({
    toDevice: async (input: { scannerId?: string }, body: object) => {
      rings.push({ scannerId: input.scannerId, body });
      return 1;
    },
  }),
}));

beforeAll(setupActionFixture);

const ADD = {
  id: 'add',
  label: 'Add',
  kind: 'add',
  input: 'balance',
  repeat: 'always',
  amount: 1,
} as const;

/** A session with a desk's device `a`, a manager's device `m`, a scan written on `a`, and a stranger's session. */
async function world(managerRole: 'manager' | 'desk' = 'manager') {
  const t = await kit.scanTemplate('Remote', { actions: [ADD] });
  const s = await makeHelpSession({ staffRole: managerRole, templateIds: [t] });
  const a = await s.device('scan');
  const desk = await s.bind(a, 'desk');
  const pass = await kit.scanPass(t, { balance: 0 });
  const scanId = (await out(await act(a.headers, codeOf(pass), { actionId: 'add' }))).scanId;
  const other = await makeHelpSession({ staffRole: 'manager', templateIds: [t] });
  const undo = (h: Record<string, string>, id = scanId) =>
    kit.post(h, `/scans/${id}/undo`, { idempotencyKey: key() });
  const signOut = (h: Record<string, string>, id: string) =>
    kit.post(h, `/devices/${id}/sign-out`, {});
  return { s, a, desk, scanId: scanId as string, other, undo, signOut };
}

const audit = (action: string, targetId: string) =>
  all<{ detail: string }>(
    kit.env.DB,
    'SELECT detail FROM audit_log WHERE action = ? AND target_id = ?',
    [action, targetId],
  );

describe('remoteUndo (D27)', () => {
  it('lets a Manager undo another device’s scan in the same session, and audits both devices', async () => {
    const w = await world();
    const res = await w.undo(w.s.first.headers);
    expect(res.status, await res.clone().text()).toBe(200);
    const [row] = await audit('scan.undo.remote', w.scanId);
    const detail = JSON.parse(row?.detail ?? '{}');
    expect(detail).toMatchObject({
      actorScannerId: w.s.first.id,
      targetScannerId: w.a.id,
      targetStaffId: w.desk.id,
    });
  });

  it('rolls the undo back when its audit row cannot be written', async () => {
    const w = await world();
    await run(
      kit.env.DB,
      `CREATE TRIGGER fail_remote_undo_audit BEFORE INSERT ON audit_log WHEN NEW.action = 'scan.undo.remote'
       BEGIN SELECT RAISE(ABORT, 'audit down'); END`,
    );
    try {
      const res = await w.undo(w.s.first.headers);
      expect(res.status).toBeGreaterThanOrEqual(400);
    } finally {
      await run(kit.env.DB, 'DROP TRIGGER fail_remote_undo_audit');
    }
    const row = await first<{ undone_by: string | null }>(
      kit.env.DB,
      'SELECT undone_by FROM scans WHERE id = ?',
      [w.scanId],
    );
    expect(row?.undone_by).toBeNull();
  });

  it('asks a Manager signed in by PIN alone for the PIN, then undoes with it', async () => {
    const w = await world();
    const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'manager', pin: '482917' });
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ?, staff_confirmed_at = NULL,
         staff_pin_kind = 'door', ownership = 'personal',
         staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?) WHERE id = ?`,
      [boss.id, now, now, boss.id, w.s.first.id],
    );
    const asked = await w.undo(w.s.first.headers);
    expect(asked.status).toBe(401);
    expect(((await asked.json()) as { code?: string }).code).toBe('REACH_CONFIRM_REQUIRED');
    const wrong = await kit.post(w.s.first.headers, `/scans/${w.scanId}/undo`, {
      idempotencyKey: key(),
      approval: { staffId: boss.id, pin: '000000' },
    });
    expect(wrong.status, await wrong.clone().text()).toBe(400);
    const res = await kit.post(w.s.first.headers, `/scans/${w.scanId}/undo`, {
      idempotencyKey: key(),
      approval: { staffId: boss.id, pin: boss.pin },
    });
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('does not raise a door-staff PIN on the PIN-alone path', async () => {
    const w = await world();
    const door = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'door', pin: '482917' });
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ?, staff_confirmed_at = NULL,
         staff_pin_kind = 'door', ownership = 'personal',
         staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?) WHERE id = ?`,
      [door.id, now, now, door.id, w.s.first.id],
    );
    const res = await kit.post(w.s.first.headers, `/scans/${w.scanId}/undo`, {
      idempotencyKey: key(),
      approval: { staffId: door.id, pin: door.pin },
    });
    expect(res.status, await res.clone().text()).toBe(403);
    expect(await audit('scan.undo.remote', w.scanId)).toHaveLength(0);
  });

  it('refuses a Desk, with SCAN_UNDO_FORBIDDEN', async () => {
    const w = await world('desk');
    const res = await w.undo(w.s.first.headers);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('SCAN_UNDO_FORBIDDEN');
    expect(await audit('scan.undo.remote', w.scanId)).toHaveLength(0);
  });

  it('refuses a Manager of another session', async () => {
    const w = await world();
    const res = await w.undo(w.other.first.headers);
    expect(res.status).toBe(403);
    expect(await audit('scan.undo.remote', w.scanId)).toHaveLength(0);
  });

  it('refuses past the undo window', async () => {
    const w = await world();
    kit.clock.advance(11 * 60_000);
    const res = await w.undo(w.s.first.headers);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('SCAN_UNDO_FORBIDDEN');
  });

  it('answers a second undo of the same scan as a scan that is gone, and audits once', async () => {
    const w = await world();
    expect((await w.undo(w.s.first.headers)).status).toBe(200);
    const again = await w.undo(w.s.first.headers);
    expect([404, 409]).toContain(again.status);
    expect(await audit('scan.undo.remote', w.scanId)).toHaveLength(1);
  });
});

describe('remote sign-out (D28)', () => {
  it('ends the target binding, records who and when, rings only that device, and audits', async () => {
    const w = await world();
    rings.length = 0;
    const res = await w.signOut(w.s.first.headers, w.a.id);
    expect(res.status, await res.clone().text()).toBe(200);
    const row = await first<{ staff_id: string | null; by: string | null; at: number | null }>(
      kit.env.DB,
      'SELECT staff_id, staff_ended_by AS by, staff_ended_at AS at FROM scanners WHERE id = ?',
      [w.a.id],
    );
    expect(row).toMatchObject({ staff_id: null, at: kit.clock.now() });
    expect(row?.by).toBeTruthy();
    expect(rings).toEqual([{ scannerId: w.a.id, body: { staff: 'signed_out' } }]);
    const [log] = await audit('scan.device.sign_out', w.a.id);
    expect(JSON.parse(log?.detail ?? '{}')).toMatchObject({
      actorScannerId: w.s.first.id,
      targetScannerId: w.a.id,
      targetStaffId: w.desk.id,
    });
    const own = await first<{ staff_id: string | null }>(
      kit.env.DB,
      'SELECT staff_id FROM scanners WHERE id = ?',
      [w.s.first.id],
    );
    expect(own?.staff_id).toBe(w.s.staff.id);
  });

  it('drops the target’s push subscription', async () => {
    const w = await world();
    await run(
      kit.env.DB,
      `INSERT INTO scan_push_subscriptions (id, org_id, mode, scanner_id, staff_id, kek_version, iv, wrapped_dek, ciphertext, created_at)
       SELECT 'sub-' || id, org_id, mode, id, staff_id, 1, X'00', X'00', X'00', 1 FROM scanners WHERE id = ?`,
      [w.a.id],
    );
    expect((await w.signOut(w.s.first.headers, w.a.id)).status).toBe(200);
    const left = await all(
      kit.env.DB,
      'SELECT id FROM scan_push_subscriptions WHERE scanner_id = ?',
      [w.a.id],
    );
    expect(left).toEqual([]);
  });

  it('shows the notice on the target’s next session read, until someone signs in', async () => {
    const w = await world();
    await w.signOut(w.s.first.headers, w.a.id);
    const session = (await (await kit.get(w.a.headers, '/session')).json()) as {
      staffEnded?: { by: string; at: number };
    };
    expect(session.staffEnded?.at).toBe(kit.clock.now());
  });

  it('refuses a Desk', async () => {
    const w = await world('desk');
    const res = await w.signOut(w.s.first.headers, w.a.id);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('REACH_FORBIDDEN');
  });

  it('refuses a device of another session, another org and mode, as not found', async () => {
    const w = await world();
    expect((await w.signOut(w.other.first.headers, w.a.id)).status).toBe(404);
    const test = await makeHelpSession({ staffRole: 'manager', mode: 'test' });
    expect((await w.signOut(test.first.headers, w.a.id)).status).toBe(404);
  });

  it('refuses itself and a device with nobody signed in', async () => {
    const w = await world();
    expect((await w.signOut(w.s.first.headers, w.s.first.id)).status).toBe(404);
    const idle = await w.s.device('scan');
    const res = await w.signOut(w.s.first.headers, idle.id);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('STAFF_NOT_BOUND');
  });

  it('is not an admin web session’s route: that is /scanners/{id}/sign-out', async () => {
    const w = await world();
    const res = await w.signOut(kit.admin(), w.a.id);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
