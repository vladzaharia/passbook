import { describe, expect, it } from 'vitest';
import { jobGrant } from '../../platform/authority.ts';
import { ADMIN_ROLE_DROP_JOB } from '../../platform/authority-restricted/user-roles.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { admin, f, installOpsRig, rig, start } from './ops-test-fixtures.ts';
import { adminRoleDropPin } from './repo-admin-revoke.ts';
import { liveAdminGrant } from './repo-platform-admin.ts';

installOpsRig();

const url = (id: string) => `/api/v1/users/${id}/platform-admin`;
const rolesOf = async (id: string) =>
  (
    await first<{ last_roles: string }>(rig.h.env.DB, 'SELECT last_roles FROM users WHERE id = ?', [
      id,
    ])
  )?.last_roles;
const ctxOf = () => createJobContext(rig.h.env, 'idp.test', { clock: rig.h.clock });

/** A caller admin and a target holding a live grant, `admin` in last_roles and a live admin session. */
async function holder() {
  const caller = await admin();
  const keeper = await admin();
  const target = await admin(['admin', 'user']);
  for (const [u, by] of [
    [caller.user.id, caller.user.id],
    [keeper.user.id, caller.user.id],
    [target.user.id, caller.user.id],
  ])
    await run(
      rig.h.env.DB,
      "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, 0)",
      [f().ids.id(), u, by],
    );
  for (const u of [caller.user.id, keeper.user.id])
    await run(
      rig.h.env.DB,
      "INSERT INTO auth_identities (provider, subject, user_id, created_at, last_used_at) VALUES ('pocketid', ?, ?, 0, 1)",
      [`sub-${u}`, u],
    );
  return { caller, target };
}

const liveSessions = async (id: string) =>
  (
    await rig.h.env.DB.prepare(
      'SELECT id_hash FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND roles LIKE \'%"admin"%\'',
    )
      .bind(id)
      .all()
  ).results.length;

describe('the admin removal is one commit', () => {
  it('rolls the revoke back when the role drop fails, and a retry repairs it', async () => {
    const { caller, target } = await holder();
    await run(
      rig.h.env.DB,
      "CREATE TRIGGER boom BEFORE UPDATE OF last_roles ON users WHEN NEW.id = '" +
        target.user.id +
        "' BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    const failed = await start(url(target.user.id), 'DELETE', caller.headers);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    expect(await liveAdminGrant(rig.h.env.DB, target.user.id)).not.toBeNull();
    expect(await rolesOf(target.user.id)).toContain('admin');
    await run(rig.h.env.DB, 'DROP TRIGGER boom');
    expect((await start(url(target.user.id), 'DELETE', caller.headers)).status).toBeLessThan(300);
    expect(await liveAdminGrant(rig.h.env.DB, target.user.id)).toBeNull();
    expect(await rolesOf(target.user.id)).not.toContain('admin');
    expect(await liveSessions(target.user.id)).toBe(0);
  });

  it('repairs a half state: grant gone, admin still named, session live', async () => {
    const { caller, target } = await holder();
    await run(
      rig.h.env.DB,
      "UPDATE platform_role_grants SET revoked_at = 1, revoked_by = ? WHERE user_id = ? AND role = 'platform_admin'",
      [caller.user.id, target.user.id],
    );
    expect(await liveSessions(target.user.id)).toBe(1);
    expect((await start(url(target.user.id), 'DELETE', caller.headers)).status).toBeLessThan(300);
    expect(await rolesOf(target.user.id)).not.toContain('admin');
    expect(await liveSessions(target.user.id)).toBe(0);
  });

  it('ends a live session when the commit landed but the crash came before endSessions', async () => {
    const { caller, target } = await holder();
    await run(
      rig.h.env.DB,
      "UPDATE platform_role_grants SET revoked_at = 1, revoked_by = ? WHERE user_id = ? AND role = 'platform_admin'",
      [caller.user.id, target.user.id],
    );
    await run(rig.h.env.DB, 'UPDATE users SET last_roles = ? WHERE id = ?', [
      '["user"]',
      target.user.id,
    ]);
    expect(await liveSessions(target.user.id)).toBe(1);
    expect((await start(url(target.user.id), 'DELETE', caller.headers)).status).toBeLessThan(300);
    expect(await liveSessions(target.user.id)).toBe(0);
  });
});

describe('the admin role drop may write nothing else', () => {
  it('refuses status on the same purpose', async () => {
    const { target } = await holder();
    const g = jobGrant(ctxOf(), {
      job: 'idp-sync',
      purpose: ADMIN_ROLE_DROP_JOB,
      target: target.user.id,
      tables: ['users'],
    });
    expect(() =>
      g.update('users', { set: { status: 'disabled' }, where: { id: target.user.id } }),
    ).toThrow(/last_roles/);
  });

  it('aborts the batch when last_roles is anything but the old roles without admin', async () => {
    const { target } = await holder();
    const old = (await rolesOf(target.user.id)) ?? '';
    for (const bad of ['["admin","user"]', '[]', '["user","console"]']) {
      const g = jobGrant(ctxOf(), {
        job: 'idp-sync',
        purpose: ADMIN_ROLE_DROP_JOB,
        target: target.user.id,
        tables: ['users'],
        codes: { stale: 'ADMIN_ROLES_CHANGED' },
      });
      g.update('users', {
        set: { last_roles: bad },
        where: { id: target.user.id, last_roles: old },
      });
      g.assert('stale', [adminRoleDropPin(target.user.id, old)]);
      await expect(g.commit()).rejects.toMatchObject({ code: 'ADMIN_ROLES_CHANGED' });
      expect(await rolesOf(target.user.id)).toBe(old);
    }
    const ok = jobGrant(ctxOf(), {
      job: 'idp-sync',
      purpose: ADMIN_ROLE_DROP_JOB,
      target: target.user.id,
      tables: ['users'],
      codes: { stale: 'ADMIN_ROLES_CHANGED' },
    });
    ok.update('users', {
      set: { last_roles: '["user"]' },
      where: { id: target.user.id, last_roles: old },
    });
    ok.assert('stale', [adminRoleDropPin(target.user.id, old)]);
    await ok.commit();
    expect(await rolesOf(target.user.id)).toBe('["user"]');
  });
});
