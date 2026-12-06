import { describe, expect, it } from 'vitest';
import { makeScanStaff, makeUser } from '../../../test/helpers/index.ts';
import { grant } from './authority.ts';
import { db } from './authority-ext-fixtures.ts';
import { STAFF_LINK_PURPOSE, STAFF_LINK_TABLES } from './authority-staff-link.ts';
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
    await run(db, "UPDATE scan_staff SET name = 'Renamed' WHERE id = ?", [staff.id]);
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

describe('a staff link ending revokes its scanners', () => {
  /** Joins a link scanner for the seeded person: the rows a join leaves, written directly. */
  async function joined(label: string) {
    const o = await seed(label);
    const f = o.x.s.f;
    const join = async (userId: string, staffId: string, session = o.x.s.scanningSessionId) => {
      const id = f.ids.id();
      const now = f.clock.now();
      await run(
        db,
        `INSERT INTO scanners (id, org_id, mode, kind, name, settings, time_zone, staff_id, created_at, updated_at)
         VALUES (?, ?, 'live', 'device', ?, '{}', 'UTC', ?, ?, ?)`,
        [id, o.x.s.org.id, `D ${id}`, staffId, now, now],
      );
      await run(
        db,
        `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, staff_user_id, device_key)
         VALUES (?, ?, ?, 'live', ?, ?)`,
        [id, session, o.x.s.org.id, userId, `k-${id}`],
      );
      return id;
    };
    const state = (id: string) =>
      first<{ revoked_at: number | null; credential_epoch: number; revoked_reason: string | null }>(
        db,
        'SELECT revoked_at, credential_epoch, revoked_reason FROM scanners WHERE id = ?',
        [id],
      );
    return { ...o, join, state };
  }

  const ended = async (s: Awaited<ReturnType<typeof joined>>, id: string, before: number) => {
    const row = await s.state(id);
    expect(row?.revoked_at).not.toBeNull();
    expect(row?.revoked_reason).toBe('staff_link_ended');
    expect(row?.credential_epoch).toBeGreaterThan(before);
  };

  it.each([
    [
      'moves to another user',
      async (s: Awaited<ReturnType<typeof joined>>) => {
        const other = await makeUser(s.x.s.f);
        await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [other.id, s.staff.id]);
      },
    ],
    [
      'is cleared',
      async (s: Awaited<ReturnType<typeof joined>>) =>
        void (await run(db, 'UPDATE scan_staff SET user_id = NULL WHERE id = ?', [s.staff.id])),
    ],
    [
      'is disabled',
      async (s: Awaited<ReturnType<typeof joined>>) =>
        void (await run(db, 'UPDATE scan_staff SET disabled_at = 5 WHERE id = ?', [s.staff.id])),
    ],
    [
      'row is deleted',
      async (s: Awaited<ReturnType<typeof joined>>) =>
        void (await run(db, 'DELETE FROM scan_staff WHERE id = ?', [s.staff.id])),
    ],
    [
      'user is deleted',
      async (s: Awaited<ReturnType<typeof joined>>) =>
        void (await run(db, 'DELETE FROM users WHERE id = ?', [s.user.id])),
    ],
    [
      'user is deactivated',
      async (s: Awaited<ReturnType<typeof joined>>) =>
        void (await run(db, "UPDATE users SET status = 'disabled' WHERE id = ?", [s.user.id])),
    ],
    [
      'org is suspended',
      async (s: Awaited<ReturnType<typeof joined>>) =>
        void (await run(db, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [s.x.s.org.id])),
    ],
  ])('when the link %s', async (name, end) => {
    const s = await joined(`slt-end-${name.replace(/\W/g, '')}`);
    const id = await s.join(s.user.id, s.staff.id);
    const before = (await s.state(id))?.credential_epoch as number;
    expect((await s.state(id))?.revoked_at).toBeNull();
    await end(s);
    await ended(s, id, before);
  });

  it('leaves other people, their scanners and unrelated updates alone', async () => {
    const s = await joined('slt-end-scope');
    const mine = await s.join(s.user.id, s.staff.id);
    const otherUser = await makeUser(s.x.s.f);
    const otherStaff = await makeScanStaff(s.x.s.f, { orgId: s.x.s.org.id });
    await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [otherUser.id, otherStaff.id]);
    const theirs = await s.join(otherUser.id, otherStaff.id);
    await run(db, "UPDATE scan_staff SET name = 'Renamed' WHERE id = ?", [s.staff.id]);
    await run(db, 'UPDATE scan_staff SET disabled_at = 5 WHERE id = ?', [otherStaff.id]);
    expect((await s.state(mine))?.revoked_at).toBeNull();
    expect((await s.state(theirs))?.revoked_at).not.toBeNull();
    await run(db, "UPDATE users SET status = 'disabled' WHERE id = ?", [otherUser.id]);
    expect((await s.state(mine))?.revoked_at).toBeNull();
    const pairing = await s.state(s.x.s.scannerId);
    expect(pairing?.revoked_at).toBeNull();
  });

  it('allows one live link device per person per scanning session', async () => {
    const s = await joined('slt-cap');
    const first1 = await s.join(s.user.id, s.staff.id);
    await expect(s.join(s.user.id, s.staff.id)).rejects.toThrow(/UNIQUE constraint/);
    await run(db, 'UPDATE scanners SET revoked_at = 9 WHERE id = ?', [first1]);
    const second = await s.join(s.user.id, s.staff.id);
    expect((await s.state(second))?.revoked_at).toBeNull();
  });

  it('refuses a staff link write of any column outside its allowlist', async () => {
    const s = await joined('slt-allow');
    const mk = () =>
      grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: {
          kind: 'staff_link',
          userId: s.user.id,
          sessionIdHash: 'h',
          orgId: s.x.s.org.id,
          staffId: s.staff.id,
          scanningSessionId: s.x.s.scanningSessionId,
          mode: 'live',
        },
        target: 'tgt',
        tables: STAFF_LINK_TABLES,
      });
    for (const col of [
      'personal_staff_id',
      'staff_level',
      'revoked_at',
      'ownership',
      'sign_in_ceiling',
    ])
      expect(() =>
        mk().insertSelect('scanners', ['id', 'staff_id', col], ['tgt', s.staff.id, 'x']),
      ).toThrow(new RegExp(`scanners\\.${col}`));
    expect(() =>
      mk().insertSelect('scanners', ['id', 'staff_id', 'staff_via'], ['tgt', s.staff.id, 'pin']),
    ).toThrow(/staff_via/);
    expect(() =>
      mk().update('scanners', { set: { staff_via: 'pin' }, where: { id: 'tgt' } }),
    ).toThrow(/staff_via/);
    expect(() =>
      mk().insertSelect('scanners', ['id', 'staff_id', 'expires_at'], ['tgt', s.staff.id, 1]),
    ).toThrow(/expiry/);
    for (const col of ['admin_user_id', 'overrides', 'org_id'])
      expect(() =>
        mk().insertSelect(
          'scanning_devices',
          ['scanner_id', 'session_id', 'staff_user_id', col],
          ['tgt', s.x.s.scanningSessionId, s.user.id, 'x'],
        ),
      ).toThrow(new RegExp(`scanning_devices\\.${col}`));
    for (const col of ['personal_staff_id', 'revoked_at', 'org_id'])
      expect(() =>
        mk().update('scanners', { set: { [col]: 'x' }, where: { id: 'tgt' } }),
      ).toThrow();
  });
});
