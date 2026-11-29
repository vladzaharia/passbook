import { describe, expect, it } from 'vitest';
import {
  fixtures,
  makeEnv,
  makeOrg,
  makeSession,
  makeUser,
  refusedWhen,
  setLimit,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { changeOrgMemberRoles, resendOrgInvitation } from './membership-replace.ts';
import { inviteOrgMember } from './membership-service.ts';

async function addMember(f: ReturnType<typeof fixtures>, orgId: string, roles: string[]) {
  const user = await makeUser(f);
  const now = f.clock.now();
  const invitation = f.ids.id();
  const membership = f.ids.id();
  const json = JSON.stringify(roles);
  await run(
    f.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [invitation, orgId, user.primaryEmail, json, f.ids.token(), now, now + 1e6, now],
  );
  await run(
    f.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [membership, orgId, user.id, invitation, json, now],
  );
  return { user, membership };
}

async function setup() {
  const f = fixtures(await makeEnv());
  const ctx = createServiceContext(f.env, { clock: f.clock });
  const org = await makeOrg(f);
  const admin = await addMember(f, org.id, ['org_admin']);
  const session = await makeSession(f, { userId: admin.user.id, roles: ['user'] });
  const auth = await createSessionStore(f.env, f.clock).resolve(session.cookieValue);
  if (!auth) throw new Error('session fixture missing');
  const invite = (roles: ('read_only' | 'template_author')[]) =>
    refusedWhen(() =>
      inviteOrgMember(ctx, auth, org.id, {
        email: `n-${f.ids.token(8).toLowerCase()}@example.com`,
        roles,
      }),
    );
  return { f, ctx, org, auth, invite };
}

describe('roles.advanced', () => {
  it('refuses an advanced role at invite below the plan, allows a basic one', async () => {
    const t = await setup();
    await setLimit(t.f.env.DB, t.org.id, 'roles.advanced', 0);
    expect(await t.invite(['template_author'])).toMatchObject({
      code: 'FEATURE_NOT_INCLUDED',
      feature: 'roles.advanced',
    });
    expect(await t.invite(['read_only'])).toBeNull();
  });

  it('allows an advanced role when the plan includes it', async () => {
    const t = await setup();
    expect(await t.invite(['template_author'])).toBeNull();
  });

  it('refuses a role change to an advanced role, but a member keeps the one they hold', async () => {
    const t = await setup();
    const m = await addMember(t.f, t.org.id, ['template_author']);
    await setLimit(t.f.env.DB, t.org.id, 'roles.advanced', 0);
    expect(
      await refusedWhen(() =>
        changeOrgMemberRoles(t.ctx, t.auth, t.org.id, m.membership, ['integration_admin']),
      ),
    ).toMatchObject({ code: 'FEATURE_NOT_INCLUDED', feature: 'roles.advanced' });
    const kept = await changeOrgMemberRoles(t.ctx, t.auth, t.org.id, m.membership, [
      'template_author',
    ]);
    expect(kept.roles).toEqual(['template_author']);
    const down = await changeOrgMemberRoles(t.ctx, t.auth, t.org.id, m.membership, ['read_only']);
    expect(down.roles).toEqual(['read_only']);
  });

  it('refuses to resend an advanced-role invitation below the plan', async () => {
    const t = await setup();
    const sent = await inviteOrgMember(t.ctx, t.auth, t.org.id, {
      email: `r-${t.f.ids.token(8).toLowerCase()}@example.com`,
      roles: ['template_author'],
    });
    await setLimit(t.f.env.DB, t.org.id, 'roles.advanced', 0);
    expect(
      await refusedWhen(() => resendOrgInvitation(t.ctx, t.auth, t.org.id, sent.id)),
    ).toMatchObject({ code: 'FEATURE_NOT_INCLUDED', feature: 'roles.advanced' });
  });
});
