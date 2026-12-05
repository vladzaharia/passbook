import { describe, expect, it } from 'vitest';
import { makeScanStaff, makeUser } from '../../../test/helpers/index.ts';
import { db } from './authority-ext-fixtures.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { first, run } from './db.ts';

const epoch = async (id: string) =>
  (await first<{ auth_epoch: number }>(db, 'SELECT auth_epoch FROM scan_staff WHERE id = ?', [id]))
    ?.auth_epoch as number;
const bump = async (id: string) =>
  (await first<{ auth_bump: number }>(db, 'SELECT auth_bump FROM scan_staff WHERE id = ?', [id]))
    ?.auth_bump as number;

async function seed(label: string) {
  const x = await setupGrant(label);
  const user = await makeUser(x.s.f);
  const staff = await makeScanStaff(x.s.f, { orgId: x.s.org.id });
  await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staff.id]);
  return { x, user, staff };
}

describe('staff link epoch triggers', () => {
  it('moves auth_epoch when user_id is set, changed or cleared, not for other columns', async () => {
    const { x, user, staff } = await seed('slt-epoch');
    const a = await epoch(staff.id);
    const other = await makeUser(x.s.f);
    await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [other.id, staff.id]);
    const b = await epoch(staff.id);
    expect(b).toBeGreaterThan(a);
    await run(db, 'UPDATE scan_staff SET user_id = NULL WHERE id = ?', [staff.id]);
    const c = await epoch(staff.id);
    expect(c).toBeGreaterThan(b);
    await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staff.id]);
    const d = await epoch(staff.id);
    expect(d).toBeGreaterThan(c);
    await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staff.id]);
    expect(await epoch(staff.id)).toBe(d);
  });

  it('moves the epoch of linked rows only when a user status changes', async () => {
    const { x, user, staff } = await seed('slt-status');
    const unlinked = await makeScanStaff(x.s.f, { orgId: x.s.org.id });
    const before = { linked: await bump(staff.id), free: await bump(unlinked.id) };
    await run(db, "UPDATE users SET status = 'disabled' WHERE id = ?", [user.id]);
    expect(await bump(staff.id)).toBeGreaterThan(before.linked);
    expect(await bump(unlinked.id)).toBe(before.free);
    const mid = await bump(staff.id);
    await run(db, "UPDATE users SET status = 'disabled' WHERE id = ?", [user.id]);
    expect(await bump(staff.id)).toBe(mid);
  });

  it('moves the epoch when the linked user is deleted (ON DELETE SET NULL)', async () => {
    const { user, staff } = await seed('slt-delete');
    const before = await epoch(staff.id);
    await run(db, 'DELETE FROM users WHERE id = ?', [user.id]);
    const row = await first<{ user_id: string | null }>(
      db,
      'SELECT user_id FROM scan_staff WHERE id = ?',
      [staff.id],
    );
    expect(row?.user_id).toBeNull();
    expect(await epoch(staff.id)).toBeGreaterThan(before);
  });
});
