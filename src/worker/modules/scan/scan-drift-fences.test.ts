import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { RACE_EPOCH_STAFF, RACE_SESSION_PATCH, RACE_STAFF_PIN_ROTATE } from './race-tags.ts';
import { getScanner, scannerEpochsOf } from './repo-device.ts';
import { scannerCredentialLost } from './scanner-credential-lost.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';
import { setupScanKit } from './test-kit.ts';

const sessions = scanningSessionsFixture();
beforeAll(sessions.setup);

describe('scanning sessions are fenced to the console mode and write only what they name', () => {
  it('refuses a device edit from the other mode', async () => {
    const { kit, call, fake } = sessions;
    const made = await call('POST', '/scanning-sessions', {
      orgId: kit.org.id,
      name: 'Fence',
      timeZone: 'UTC',
    });
    const session = (await made.json()) as { id: string };
    const dev = await call('POST', `/scanning-sessions/${session.id}/devices`, {
      name: 'Door',
      surface: 'phone',
    });
    const device = (await dev.json()) as { id: string };
    const res = await call(
      'PATCH',
      `/scanning-sessions/${session.id}/devices/${device.id}`,
      { name: 'Hijacked' },
      fake.admin({ mode: 'test' }),
    );
    await expectProblem(res, 404, 'SCANNING_SESSION_NOT_FOUND');
    const row = await first<{ name: string }>(
      kit.env.DB,
      'SELECT name FROM scanners WHERE id = ?',
      [device.id],
    );
    expect(row?.name).toBe('Door');
  });

  it('a concurrent rename survives a status-only session edit', async () => {
    const { kit, call } = sessions;
    const made = await call('POST', '/scanning-sessions', {
      orgId: kit.org.id,
      name: 'Original',
      timeZone: 'UTC',
    });
    const session = (await made.json()) as { id: string };
    const { result, fired } = await beforeBatch(
      kit.env,
      RACE_SESSION_PATCH,
      async (db) =>
        void (await run(
          db,
          "UPDATE scanning_sessions SET name = 'Renamed meanwhile' WHERE id = ?",
          [session.id],
        )),
      () => call('PATCH', `/scanning-sessions/${session.id}`, { timeZone: 'Europe/Berlin' }),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(200);
    const row = await first<{ name: string; time_zone: string }>(
      kit.env.DB,
      'SELECT name, time_zone FROM scanning_sessions WHERE id = ?',
      [session.id],
    );
    expect(row).toEqual({ name: 'Renamed meanwhile', time_zone: 'Europe/Berlin' });
  });
});

describe('only a changed device credential unpairs', () => {
  it('token, CSRF secret, revocation and expiry are gone; an epoch move alone is not', async () => {
    const kit = await setupScanKit();
    const device = await kit.scanner({ settings: { staffSignIn: true } });
    const read = async () => {
      const row = await getScanner(kit.env.DB, device.id);
      if (!row) throw new Error('Missing scanner.');
      return row;
    };
    const held = await read();
    const actor = {
      principal: 'scanner',
      scanner: held,
      scannerCsrfProof: null,
    } as unknown as ScanActor;
    const gone = () =>
      scannerCredentialLost(createServiceContext(kit.env, { clock: kit.clock }), actor);
    expect(await gone()).toBe(false);
    const change = (set: string, ...params: (string | number | null)[]) =>
      run(kit.env.DB, `UPDATE scanners SET ${set}, updated_at = updated_at + 1 WHERE id = ?`, [
        ...params,
        device.id,
      ]);
    // A pair code issued, a mode move: the credential epoch moves, the token and secret stay.
    await change("pair_code_hash = 'x', pair_expires_at = ?", kit.clock.now() + 1000);
    expect(scannerEpochsOf(await read()).credential).toBeGreaterThan(
      scannerEpochsOf(held).credential,
    );
    expect(await gone()).toBe(false);
    await change("csrf_secret = 'rotated'");
    expect(await gone()).toBe(true);
    await change('csrf_secret = ?', held.csrfSecret);
    expect(await gone()).toBe(false);
    await change("token_hash = 'other'");
    expect(await gone()).toBe(true);
    await change('token_hash = ?, revoked_at = ?', held.tokenHash, kit.clock.now());
    expect(await gone()).toBe(true);
    await change('revoked_at = NULL, expires_at = ?', kit.clock.now() - 1);
    expect(await gone()).toBe(true);
  });
});

describe('staff sign-in answers from the committed state', () => {
  it('retries a capture that lost a race instead of answering 409', async () => {
    const kit = await setupScanKit();
    const templateId = await kit.scanTemplate('Check-in', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    });
    const scanner = await kit.scanner({
      templateIds: [templateId],
      settings: { staffSignIn: true },
    });
    const person = await kit.staff('door', 'Dana');
    const { result, fired } = await beforeBatch(
      kit.env,
      RACE_EPOCH_STAFF,
      async (db) =>
        void (await run(db, "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [person.id])),
      () => kit.post(scanner.headers, '/staff', { staffId: person.id, pin: person.pin }),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(200);
    expect(((await result.json()) as { staff: { role: string } | null }).staff?.role).toBe('desk');
  });
});

describe('a sign-in still ends when its person changed in the credential', () => {
  it('does not follow a PIN change that lands before the readback', async () => {
    const kit = await setupScanKit();
    const templateId = await kit.scanTemplate('Check-in', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    });
    const scanner = await kit.scanner({
      templateIds: [templateId],
      settings: { staffSignIn: true },
    });
    const person = await kit.staff('door', 'Dana');
    const { result, fired } = await beforeBatch(
      kit.env,
      RACE_EPOCH_STAFF,
      async (db) =>
        void (await run(db, "UPDATE scan_staff SET pin_hash = 'moved' WHERE id = ?", [person.id])),
      () => kit.post(scanner.headers, '/staff', { staffId: person.id, pin: person.pin }),
    );
    expect(fired).toBe(true);
    expect(((await result.json()) as { staff: unknown }).staff ?? null).toBeNull();
  });
});

describe('a sign-in retry is as strict as the first sign-in', () => {
  async function signInDuring(
    mutate: (
      db: D1Database,
      ids: { staff: string; scanner: string },
      other: string,
    ) => Promise<void>,
  ) {
    const kit = await setupScanKit();
    const templateId = await kit.scanTemplate('Check-in', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    });
    const scanner = await kit.scanner({
      templateIds: [templateId],
      settings: { staffSignIn: true },
    });
    const person = await kit.staff('door', 'Dana');
    const other = await kit.staff('door', 'Other');
    await run(kit.env.DB, "UPDATE scanners SET sign_in_ceiling = 'door' WHERE id = ?", [
      scanner.id,
    ]);
    const { result, fired } = await beforeBatch(
      kit.env,
      RACE_EPOCH_STAFF,
      (db) => mutate(db, { staff: person.id, scanner: scanner.id }, other.id),
      () => kit.post(scanner.headers, '/staff', { staffId: person.id, pin: person.pin }),
    );
    expect(fired).toBe(true);
    const body = (await result.json()) as { staff?: unknown; code?: string };
    const bound = await first<{ staff_id: string | null }>(
      kit.env.DB,
      'SELECT staff_id FROM scanners WHERE id = ?',
      [scanner.id],
    );
    // The next request must find nothing to end: no stale binding, so no end audit for a refused sign-in.
    await kit.get(scanner.headers, '/session');
    const ended = await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'scan.staff_binding.ended' AND target_id = ?",
      [person.id],
    );
    return {
      status: result.status,
      body,
      boundTo: bound?.staff_id ?? null,
      ended: ended?.n ?? -1,
      staff: person.id,
    };
  }

  it('does not bind a role raised above the device ceiling in the window', async () => {
    const r = await signInDuring(async (db, ids) => {
      await run(db, "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [ids.staff]);
    });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('SIGN_IN_ROLE_NOT_ALLOWED');
    expect(r.boundTo).toBeNull();
    expect(r.ended).toBe(0);
  });

  it('does not bind a device made Personal for someone else in the window', async () => {
    const r = await signInDuring(async (db, ids, other) => {
      await run(db, "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [ids.staff]);
      await run(
        db,
        "UPDATE scanners SET ownership = 'personal', personal_staff_id = ? WHERE id = ?",
        [other, ids.scanner],
      );
    });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('SCAN_STAFF_CHANGED');
    expect(r.boundTo).toBeNull();
    expect(r.ended).toBe(0);
  });

  it('ends the sign-in on an auth_bump in the window', async () => {
    const r = await signInDuring(async (db, ids) => {
      await run(db, 'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = ?', [ids.staff]);
    });
    expect(r.body.staff ?? null).toBeNull();
  });

  it('ends the sign-in on a reset to the same PIN in the window', async () => {
    const r = await signInDuring(async (db, ids) => {
      await run(db, 'UPDATE scan_staff SET pin_set_at = pin_set_at + 1 WHERE id = ?', [ids.staff]);
    });
    expect(r.body.staff ?? null).toBeNull();
  });

  it('refuses with SCAN_STAFF_CHANGED when the scanner config moved in the window', async () => {
    const r = await signInDuring(async (db, ids) => {
      await run(db, "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [ids.staff]);
      await run(db, "UPDATE scanners SET time_zone = 'Asia/Tokyo' WHERE id = ?", [ids.scanner]);
    });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('SCAN_STAFF_CHANGED');
  });
});

describe('a PIN reset is derived from the credential it read', () => {
  const staffKit = setupStaffAdminTestKit();
  it('is refused with 409 when the credential changed before the commit', async () => {
    const person = await staffKit.create('Stale');
    const before = await first<{ pin_hash: string }>(
      staffKit.env.DB,
      'SELECT pin_hash FROM scan_staff WHERE name = ?',
      ['Stale'],
    );
    const { result, fired } = await beforeBatch(
      staffKit.env,
      RACE_STAFF_PIN_ROTATE,
      async (db) =>
        void (await run(db, "UPDATE scan_staff SET pin_hash = 'moved' WHERE name = 'Stale'")),
      () => Promise.resolve(staffKit.send('POST', staffKit.resetPath(person.staff.id))),
    );
    expect(fired).toBe(true);
    await expectProblem(result, 409, 'SCAN_STAFF_CHANGED');
    const after = await first<{ pin_hash: string }>(
      staffKit.env.DB,
      'SELECT pin_hash FROM scan_staff WHERE name = ?',
      ['Stale'],
    );
    expect(after?.pin_hash).toBe('moved');
    expect(before?.pin_hash).not.toBe('moved');
  });
});
