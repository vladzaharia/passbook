import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { getScanner } from './repo-device.ts';
import { confirmStaff } from './repo-device-staff.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);

const epochOf = async (id: string) =>
  (
    await first<{ e: number }>(
      fixture.kit.env.DB,
      'SELECT auth_epoch AS e FROM scan_staff WHERE id = ?',
      [id],
    )
  )?.e ?? -1;

async function signedIn(role: 'door' | 'desk' = 'desk') {
  const { kit, signIn, session } = fixture;
  const staff = await makeScanStaff(kit.fx, { orgId: kit.org.id, role });
  const scanner = await kit.scanner({ settings: { staffSignIn: true } });
  expect((await session(await signIn(scanner.headers, staff), staff.pin)).staff?.id).toBe(staff.id);
  return { staff, scanner };
}

const staffIdOn = async (scannerId: string) =>
  (await getScanner(fixture.kit.env.DB, scannerId))?.staffId;

const endedAudit = async (staffId: string) =>
  all<{ detail: string }>(
    fixture.kit.env.DB,
    "SELECT detail FROM audit_log WHERE action = 'scan.staff_binding.ended' AND target_id = ?",
    [staffId],
  );

describe('a binding stores the staff epoch it was made under', () => {
  it('sign-in records the current epoch', async () => {
    const { staff, scanner } = await signedIn();
    const row = await getScanner(fixture.kit.env.DB, scanner.id);
    expect(row?.staffAuthEpoch).toBe(await epochOf(staff.id));
    expect(row?.staffAuthEpoch).toBeGreaterThan(0);
  });

  it.each([
    ['a role change', "UPDATE scan_staff SET role = 'manager' WHERE id = ?"],
    ['a disable', 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?'],
    [
      'a PIN reset',
      "UPDATE scan_staff SET pin_hash = 'new' || pin_hash, pin_set_at = pin_set_at + 1 WHERE id = ?",
    ],
    ['a badge-style bump', 'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = ?'],
  ])('%s ends the binding on the next request', async (_name, sql) => {
    const { staff, scanner } = await signedIn();
    const before = await epochOf(staff.id);
    await run(fixture.kit.env.DB, sql, [staff.id]);
    expect(await epochOf(staff.id)).toBe(before + 1);
    await fixture.problem(
      await fixture.action(scanner.headers, await fixture.kit.scanPass(fixture.deskTemplate)),
      403,
      'STAFF_REQUIRED',
    );
    expect(await staffIdOn(scanner.id)).toBeNull();
  });

  it('a bump alongside a role change moves the epoch once', async () => {
    const { staff } = await signedIn();
    const before = await epochOf(staff.id);
    await run(
      fixture.kit.env.DB,
      "UPDATE scan_staff SET role = 'manager', auth_bump = auth_bump + 1 WHERE id = ?",
      [staff.id],
    );
    expect(await epochOf(staff.id)).toBe(before + 1);
  });

  it('a role change with no other write ends it and is audited with its reason', async () => {
    const { staff, scanner } = await signedIn();
    await run(fixture.kit.env.DB, "UPDATE scan_staff SET role = 'manager' WHERE id = ?", [
      staff.id,
    ]);
    expect((await fixture.getSession(scanner.headers)).status).toBe(200);
    expect(await staffIdOn(scanner.id)).toBeNull();
    const rows = await endedAudit(staff.id);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toEqual({ reason: 'auth_epoch' });
  });

  it('leaves another staff member signed in on another device alone', async () => {
    const { kit, signIn, session } = fixture;
    const a = await signedIn();
    const other = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk' });
    const device = await kit.scanner({ settings: { staffSignIn: true } });
    await session(await signIn(device.headers, other), other.pin);
    await run(kit.env.DB, "UPDATE scan_staff SET role = 'manager' WHERE id = ?", [a.staff.id]);
    expect((await fixture.getSession(a.scanner.headers)).status).toBe(200);
    expect(await staffIdOn(a.scanner.id)).toBeNull();
    expect(await staffIdOn(device.id)).toBe(other.id);
    expect((await session(await fixture.getSession(device.headers))).staff?.id).toBe(other.id);
  });

  it('enabling after a disable does not revive the old binding', async () => {
    const { staff, scanner } = await signedIn();
    const old = (await getScanner(fixture.kit.env.DB, scanner.id))?.staffAuthEpoch ?? 0;
    await run(fixture.kit.env.DB, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [staff.id]);
    await run(fixture.kit.env.DB, 'UPDATE scan_staff SET disabled_at = NULL WHERE id = ?', [
      staff.id,
    ]);
    // The binding as it was before the disable, put back.
    await run(
      fixture.kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ?, staff_auth_epoch = ? WHERE id = ?',
      [staff.id, fixture.kit.clock.now(), fixture.kit.clock.now(), old, scanner.id],
    );
    expect((await fixture.getSession(scanner.headers)).status).toBe(200);
    expect(await staffIdOn(scanner.id)).toBeNull();
  });

  it('a binding made before the column existed (epoch 0) ends fail closed', async () => {
    const { staff, scanner } = await signedIn();
    await run(fixture.kit.env.DB, 'UPDATE scanners SET staff_auth_epoch = 0 WHERE id = ?', [
      scanner.id,
    ]);
    expect((await fixture.getSession(scanner.headers)).status).toBe(200);
    expect(await staffIdOn(scanner.id)).toBeNull();
    expect(await endedAudit(staff.id)).toHaveLength(1);
  });

  it('idle expiry ends a binding without an audit row', async () => {
    const { kit } = fixture;
    const staff = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk' });
    const scanner = await kit.scanner({
      settings: { staffSignIn: true },
      staffId: staff.id,
      staffSeenAt: kit.clock.now() - 16 * 60_000,
    });
    await fixture.getSession(scanner.headers);
    expect(await staffIdOn(scanner.id)).toBeNull();
    expect(await endedAudit(staff.id)).toHaveLength(0);
  });
});

describe('a commit in flight', () => {
  it('fails when the staff epoch is bumped between the read and the commit', async () => {
    const { staff, scanner } = await signedIn();
    const row = await getScanner(fixture.kit.env.DB, scanner.id);
    if (!row) throw new Error('no scanner');
    const { result, fired } = await beforeBatch(
      fixture.kit.env,
      'staff_confirmed_at',
      (db) => run(db, 'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE id = ?', [staff.id]),
      () =>
        confirmStaff(fixture.kit.ctx, row, { id: staff.id, authEpoch: row.staffAuthEpoch }).then(
          () => 'applied',
          (e: Error) => e.message,
        ),
    );
    expect(fired).toBe(true);
    expect(result).toMatch(/Staff changed/);
  });

  it('fails when the binding was remade under another epoch between the read and the commit', async () => {
    const { staff, scanner } = await signedIn();
    const row = await getScanner(fixture.kit.env.DB, scanner.id);
    if (!row) throw new Error('no scanner');
    const { result, fired } = await beforeBatch(
      fixture.kit.env,
      'staff_confirmed_at',
      (db) =>
        run(db, 'UPDATE scanners SET staff_auth_epoch = staff_auth_epoch + 5 WHERE id = ?', [
          scanner.id,
        ]),
      () =>
        confirmStaff(fixture.kit.ctx, row, { id: staff.id, authEpoch: row.staffAuthEpoch }).then(
          () => 'applied',
          (e: Error) => e.message,
        ),
    );
    expect(fired).toBe(true);
    expect(result).toMatch(/Staff changed/);
  });
});
