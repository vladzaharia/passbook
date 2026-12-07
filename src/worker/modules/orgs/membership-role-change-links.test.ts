import { describe, expect, it } from 'vitest';
import {
  fixtures,
  makeEnv,
  makeOrg,
  makeScanStaff,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import type { OrgRole } from '../../../shared/contracts/org-membership.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { changeOrgMemberRoles } from './membership-replace.ts';
import { revokeOrgMembership } from './membership-service.ts';

async function setup() {
  const env = await makeEnv();
  const f = fixtures(env);
  const ctx = createServiceContext(env, { clock: f.clock });
  const org = await makeOrg(f);
  const join = async (roles: OrgRole[]) => {
    const user = await makeUser(f);
    const invitationId = f.ids.id();
    const id = f.ids.id();
    const now = f.clock.now();
    await run(
      env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invitationId,
        org.id,
        user.primaryEmail,
        JSON.stringify(roles),
        f.ids.token(),
        now,
        now + 1e6,
        now,
      ],
    );
    await run(
      env.DB,
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, org.id, user.id, invitationId, JSON.stringify(roles), now],
    );
    const session = await makeSession(f, { userId: user.id, roles: ['user'] });
    const auth = await createSessionStore(env, f.clock).resolve(session.cookieValue);
    if (!auth) throw new Error('session fixture missing');
    return { user, id, auth };
  };
  const admin = await join(['org_admin']);
  const member = await join(['pass_operator']);
  const sso = await makeSession(f, { userId: member.user.id, amr: 'org_sso', scopeOrg: org.id });
  const staff = await makeScanStaff(f, { orgId: org.id });
  await run(env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [member.user.id, staff.id]);
  const bump = async () =>
    (
      await first<{ auth_bump: number }>(env.DB, 'SELECT auth_bump FROM scan_staff WHERE id = ?', [
        staff.id,
      ])
    )?.auth_bump;
  const ssoRevoked = async () =>
    (
      await first<{ revoked_at: number | null }>(
        env.DB,
        `SELECT revoked_at FROM sessions WHERE user_id = ? AND amr = 'org_sso'`,
        [member.user.id],
      )
    )?.revoked_at;
  return { ctx, org, admin, member, sso, bump, ssoRevoked };
}

describe('role change versus removal', () => {
  it('a role change leaves staff sign-in and org sign-on sessions intact', async () => {
    const t = await setup();
    await changeOrgMemberRoles(t.ctx, t.admin.auth, t.org.id, t.member.id, ['template_author']);
    expect(await t.bump()).toBe(0);
    expect(await t.ssoRevoked()).toBeNull();
  });

  it('a removal revokes both', async () => {
    const t = await setup();
    await revokeOrgMembership(t.ctx, t.admin.auth, t.org.id, t.member.id);
    expect(await t.bump()).toBe(1);
    expect(await t.ssoRevoked()).not.toBeNull();
  });
});
