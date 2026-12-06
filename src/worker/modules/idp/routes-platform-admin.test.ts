import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeSession } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { mayPublish } from '../channels/repo-replace.ts';
import { person } from './access-test-fixtures.ts';
import { drainIdp } from './jobs.ts';
import { admin, f, installOpsRig, rig, start } from './ops-test-fixtures.ts';
import { isLiveAdmin } from './platform-admin.ts';
import { liveAdminGrant } from './repo-platform-admin.ts';

installOpsRig();

const grantUrl = (id: string) => `/api/v1/users/${id}/platform-admin`;
const membersUrl = '/api/v1/platform/idp/groups/platform_admin/members';

/** An admin the caller can act as: a live grant, a Polaris ID account, a session. */
async function caller() {
  const a = await admin();
  const subject = `sub-${a.user.id}`;
  await run(
    rig.h.env.DB,
    "INSERT INTO auth_identities (provider, subject, user_id, created_at, last_used_at) VALUES ('pocketid', ?, ?, 0, 1)",
    [subject, a.user.id],
  );
  await run(
    rig.h.env.DB,
    "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, 0)",
    [f().ids.id(), a.user.id, a.user.id],
  );
  rig.idp.addAccount(subject, { class: 'linked' });
  return { ...a, subject };
}

/** A user who has signed in with Polaris ID, ready to be made an admin. */
async function candidate(signedIn = true) {
  const p = await person(f());
  if (signedIn)
    await run(rig.h.env.DB, 'UPDATE auth_identities SET last_used_at = 1 WHERE subject = ?', [
      p.subject,
    ]);
  rig.idp.addAccount(p.subject, { class: 'linked', email: p.email, emailVerified: true });
  return p;
}

const mailed = () => {
  const sent: { to: string; subject: string; text?: string }[] = [];
  (rig.h.env as { EMAIL: unknown }).EMAIL = {
    send: async (m: { to: string; subject: string; text?: string }) => {
      sent.push({ to: m.to, subject: m.subject, text: m.text });
      return { messageId: 'm' };
    },
  };
  return sent;
};
const inGroup = (subject: string) => rig.idp.accounts.get(subject)?.roles.has('platform_admin');

describe('who may', () => {
  it('refuses keys, Workbench tokens, break-glass, no step-up and non-admins', async () => {
    const c = await caller();
    const t = await candidate();
    const key = await makeApiKey(f());
    const stale = await makeSession(f(), {
      userId: c.user.id,
      roles: ['admin', 'user'],
      authTime: rig.h.clock.now() - 3 * 3600_000,
    });
    for (const [method, path] of [
      ['POST', grantUrl(t.id)],
      ['DELETE', grantUrl(t.id)],
      ['POST', membersUrl],
      ['DELETE', `${membersUrl}/${t.id}`],
    ] as const) {
      const json = path === membersUrl ? { userId: t.id } : undefined;
      const call = (headers: Record<string, string>) =>
        rig.h.call(path, { method, headers, ...(json ? { json } : {}) });
      expect((await call({})).status).toBe(401);
      await expectProblem(await call(key.headers), 403, 'PERSON_REQUIRED');
      await expectProblem(await call((await admin(['user'])).headers), 403, 'FORBIDDEN');
      await expectProblem(
        await call((await admin(['admin', 'user'], 'magic_link')).headers),
        403,
        'IDP_SIGN_IN_REQUIRED',
      );
      const glass = await makeSession(f(), {
        userId: c.user.id,
        roles: ['admin', 'user'],
        amr: 'breakglass',
      });
      await expectProblem(await call(glass.headers), 403, 'IDP_SIGN_IN_REQUIRED');
      await expectProblem(await call(stale.headers), 403, 'STEP_UP_REQUIRED');
      // A Workbench token never falls back to the cookie.
      expect(
        (await call({ ...c.headers, authorization: 'Bearer pbtry_x' })).status,
      ).toBeGreaterThanOrEqual(400);
    }
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toBeNull();
    expect(rig.idp.writes).toBe(0);
  });

  it('lets a Platform key read the members', async () => {
    const key = await makeApiKey(f(), {
      orgId: null,
      kind: 'platform',
      scopes: ['platform:groups'],
      expiresAt: rig.h.clock.now() + 30 * 86_400_000,
      ipAllow: ['198.51.100.0/24'],
    });
    expect(
      (
        await rig.h.call(membersUrl, {
          headers: { ...key.headers, 'cf-connecting-ip': '198.51.100.7' },
        })
      ).status,
    ).toBe(200);
  });
});

describe('grant', () => {
  it('writes the grant, then the group, audits, and mails every admin; a repeat changes nothing', async () => {
    const c = await caller();
    const t = await candidate();
    const sent = mailed();
    const res = await start(grantUrl(t.id), 'POST', c.headers);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: t.id, platformAdmin: true, group: 'in' });
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toMatchObject({ idp_group: 'added' });
    expect(inGroup(t.subject)).toBe(true);
    expect(sent.map((m) => m.to)).toEqual(expect.arrayContaining([c.user.primaryEmail, t.email]));
    expect(
      await all(
        rig.h.env.DB,
        "SELECT id FROM audit_log WHERE action = 'idp.platform_admin_grant' AND target_id = ?",
        [t.id],
      ),
    ).toHaveLength(1);
    const mails = sent.length;
    const again = await start(grantUrl(t.id), 'POST', c.headers);
    expect(await again.json()).toEqual({ userId: t.id, platformAdmin: true, group: 'in' });
    expect(sent).toHaveLength(mails);
    expect(
      await all(
        rig.h.env.DB,
        "SELECT id FROM platform_role_grants WHERE user_id = ? AND role = 'platform_admin'",
        [t.id],
      ),
    ).toHaveLength(1);
  });

  it('refuses an inactive, never signed in or multi-account user', async () => {
    const c = await caller();
    const never = await candidate(false);
    const off = await candidate();
    await run(rig.h.env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [off.id]);
    const two = await candidate();
    await run(
      rig.h.env.DB,
      "INSERT INTO auth_identities (provider, subject, user_id, created_at, last_used_at) VALUES ('pocketid', ?, ?, 0, 1)",
      [`${two.subject}-b`, two.id],
    );
    for (const t of [never, off, two])
      await expectProblem(await start(grantUrl(t.id), 'POST', c.headers), 409, 'IDP_ADMIN_TARGET');
    expect(rig.idp.writes).toBe(0);
  });

  it('keeps the grant when Polaris ID is frozen, and a retry adds the group', async () => {
    const c = await caller();
    const t = await candidate();
    rig.idp.frozen = true;
    expect((await start(grantUrl(t.id), 'POST', c.headers)).status).toBe(503);
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toMatchObject({ idp_group: null });
    rig.idp.frozen = false;
    const retry = await start(grantUrl(t.id), 'POST', c.headers);
    expect(await retry.json()).toMatchObject({ group: 'in' });
    expect(inGroup(t.subject)).toBe(true);
  });
});

describe('confirm', () => {
  it('writes PassBook only for an admin already added in Polaris ID', async () => {
    const c = await caller();
    const t = await candidate();
    rig.idp.accounts.get(t.subject)?.roles.add('platform_admin');
    const before = rig.idp.writes;
    const list = (await (await rig.h.call(membersUrl, { headers: c.headers })).json()) as {
      items: { subject: string; source: string }[];
    };
    expect(list.items).toContainEqual(
      expect.objectContaining({ subject: t.subject, source: 'polaris_id' }),
    );
    const res = await start(membersUrl, 'POST', c.headers, { userId: t.id });
    expect(await res.json()).toEqual({ userId: t.id, platformAdmin: true, group: 'external' });
    expect(rig.idp.writes).toBe(before);
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toMatchObject({ idp_group: null });
    expect(
      await first(
        rig.h.env.DB,
        "SELECT id FROM audit_log WHERE action = 'idp.platform_admin_confirm' AND target_id = ?",
        [t.id],
      ),
    ).not.toBeNull();
  });
});

describe('remove', () => {
  async function made() {
    const c = await caller();
    const t = await candidate();
    await start(grantUrl(t.id), 'POST', c.headers);
    return { c, t };
  }

  it('refuses yourself, the last admin and a pinned subject', async () => {
    const { c, t } = await made();
    await expectProblem(
      await start(grantUrl(c.user.id), 'DELETE', c.headers),
      409,
      'IDP_ADMIN_SELF',
    );
    (rig.h.env as { OIDC_PLATFORM_ADMIN_SUBJECTS?: string }).OIDC_PLATFORM_ADMIN_SUBJECTS =
      t.subject;
    await expectProblem(await start(grantUrl(t.id), 'DELETE', c.headers), 409, 'IDP_ADMIN_PINNED');
    (rig.h.env as { OIDC_PLATFORM_ADMIN_SUBJECTS?: string }).OIDC_PLATFORM_ADMIN_SUBJECTS = '';
    // Only the target is left active: the caller's own grant ends, so the target is the last one.
    await run(
      rig.h.env.DB,
      "UPDATE platform_role_grants SET revoked_at = 1, revoked_by = user_id WHERE role = 'platform_admin' AND revoked_at IS NULL AND user_id != ?",
      [t.id],
    );
    await expectProblem(await start(grantUrl(t.id), 'DELETE', c.headers), 409, 'IDP_ADMIN_LAST');
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).not.toBeNull();
  });

  it('revokes, ends admin sessions and removes the group', async () => {
    const { c, t } = await made();
    const theirs = await makeSession(f(), { userId: t.id, roles: ['admin', 'user'] });
    const res = await start(grantUrl(t.id), 'DELETE', c.headers);
    expect(await res.json()).toEqual({ userId: t.id, platformAdmin: false, group: 'none' });
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toBeNull();
    expect(inGroup(t.subject)).toBe(false);
    expect((await rig.h.call('/api/v1/me', { headers: theirs.headers })).status).toBe(401);
    const again = await start(grantUrl(t.id), 'DELETE', c.headers);
    expect(await again.json()).toMatchObject({ platformAdmin: false, group: 'none' });
  });

  it('ends the grant and sessions when Polaris ID is frozen, and a repeat finishes the group', async () => {
    const { c, t } = await made();
    const theirs = await makeSession(f(), { userId: t.id, roles: ['admin', 'user'] });
    rig.idp.frozen = true;
    const res = await start(grantUrl(t.id), 'DELETE', c.headers);
    expect(await res.json()).toEqual({ userId: t.id, platformAdmin: false, group: 'queued' });
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toBeNull();
    expect((await rig.h.call('/api/v1/me', { headers: theirs.headers })).status).toBe(401);
    expect(inGroup(t.subject)).toBe(true);
    rig.idp.frozen = false;
    const done = await start(grantUrl(t.id), 'DELETE', c.headers);
    expect(await done.json()).toMatchObject({ group: 'none' });
    expect(inGroup(t.subject)).toBe(false);
  });

  it('leaves a membership PassBook did not add', async () => {
    const c = await caller();
    const t = await candidate();
    rig.idp.accounts.get(t.subject)?.roles.add('platform_admin');
    await start(membersUrl, 'POST', c.headers, { userId: t.id });
    const res = await start(`${membersUrl}/${t.id}`, 'DELETE', c.headers);
    expect(await res.json()).toEqual({ userId: t.id, platformAdmin: false, group: 'external' });
    expect(inGroup(t.subject)).toBe(true);
  });
});

describe('owed removal', () => {
  const drain = () => drainIdp(createJobContext(rig.h.env, 'idp.test', { clock: rig.h.clock }));

  async function revokedWhileFrozen() {
    // The file's D1 lasts across tests: removals owed by earlier ones would take the drain's one try.
    await run(
      rig.h.env.DB,
      "UPDATE platform_role_grants SET idp_group = 'removed' WHERE revoked_at IS NOT NULL AND idp_group = 'added'",
    );
    const c = await caller();
    const t = await candidate();
    await start(grantUrl(t.id), 'POST', c.headers);
    rig.idp.frozen = true;
    await start(grantUrl(t.id), 'DELETE', c.headers);
    return { c, t };
  }

  it('is retried by the drain until the group is clear', async () => {
    const { t } = await revokedWhileFrozen();
    await drain();
    expect(inGroup(t.subject)).toBe(true);
    rig.idp.frozen = false;
    rig.h.clock.advance(11 * 60_000);
    await drain();
    expect(inGroup(t.subject)).toBe(false);
    expect(
      await first(
        rig.h.env.DB,
        "SELECT id FROM platform_role_grants WHERE user_id = ? AND idp_group = 'removed'",
        [t.id],
      ),
    ).not.toBeNull();
  });

  it('shows the grant and the owed removal in the access view', async () => {
    const { c, t } = await revokedWhileFrozen();
    const view = async () =>
      (await (await rig.h.call(`/api/v1/users/${t.id}/access`, { headers: c.headers })).json()) as {
        adminGrant: boolean;
        adminPending: boolean;
      };
    expect(await view()).toMatchObject({ adminGrant: false, adminPending: true });
    rig.idp.frozen = false;
    const u = await candidate();
    await start(grantUrl(u.id), 'POST', c.headers);
    const granted = (await (
      await rig.h.call(`/api/v1/users/${u.id}/access`, { headers: c.headers })
    ).json()) as { adminGrant: boolean; adminPending: boolean; platformAdmin: boolean };
    expect(granted).toMatchObject({ adminGrant: true, adminPending: false, platformAdmin: false });
  });

  it('lists the member with name, email and the pin', async () => {
    const c = await caller();
    const t = await candidate();
    await start(grantUrl(t.id), 'POST', c.headers);
    (rig.h.env as { OIDC_PLATFORM_ADMIN_SUBJECTS?: string }).OIDC_PLATFORM_ADMIN_SUBJECTS =
      t.subject;
    const list = (await (await rig.h.call(membersUrl, { headers: c.headers })).json()) as {
      items: { subject: string; email: string | null; pinned: boolean }[];
    };
    (rig.h.env as { OIDC_PLATFORM_ADMIN_SUBJECTS?: string }).OIDC_PLATFORM_ADMIN_SUBJECTS = '';
    expect(list.items).toContainEqual(
      expect.objectContaining({ subject: t.subject, email: t.email, pinned: true }),
    );
    expect(list.items).toContainEqual(
      expect.objectContaining({ subject: c.subject, pinned: false }),
    );
  });

  it('shows pending in the members and refuses Confirm', async () => {
    const { c, t } = await revokedWhileFrozen();
    rig.idp.frozen = false;
    const list = (await (await rig.h.call(membersUrl, { headers: c.headers })).json()) as {
      items: { subject: string; pending: boolean }[];
    };
    expect(list.items).toContainEqual(
      expect.objectContaining({ subject: t.subject, pending: true }),
    );
    await expectProblem(
      await start(membersUrl, 'POST', c.headers, { userId: t.id }),
      409,
      'IDP_ADMIN_PENDING_REMOVAL',
    );
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toBeNull();
  });
});

describe('seeded admin override', () => {
  async function seeded() {
    const c = await caller();
    const t = await candidate();
    await run(
      rig.h.env.DB,
      "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, 0)",
      [f().ids.id(), t.id, c.user.id],
    );
    rig.idp.accounts.get(t.subject)?.roles.add('platform_admin');
    return { c, t };
  }

  it('is removed from the group only with group=remove_external, and audited', async () => {
    const { c, t } = await seeded();
    const res = await start(`${grantUrl(t.id)}?group=remove_external`, 'DELETE', c.headers);
    expect(await res.json()).toEqual({ userId: t.id, platformAdmin: false, group: 'none' });
    expect(inGroup(t.subject)).toBe(false);
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toBeNull();
    expect(
      await first(
        rig.h.env.DB,
        "SELECT id FROM audit_log WHERE action = 'idp.remove_external' AND target_id = ?",
        [t.id],
      ),
    ).not.toBeNull();
  });

  it('leaves the group without the option', async () => {
    const { c, t } = await seeded();
    await start(grantUrl(t.id), 'DELETE', c.headers);
    expect(inGroup(t.subject)).toBe(true);
  });

  it('keeps the last-admin refusal and the person-only gate', async () => {
    const { c, t } = await seeded();
    const key = await makeApiKey(f());
    await expectProblem(
      await rig.h.call(`${grantUrl(t.id)}?group=remove_external`, {
        method: 'DELETE',
        headers: key.headers,
      }),
      403,
      'PERSON_REQUIRED',
    );
    await run(
      rig.h.env.DB,
      "UPDATE platform_role_grants SET revoked_at = 1, revoked_by = user_id WHERE role = 'platform_admin' AND revoked_at IS NULL AND user_id != ?",
      [t.id],
    );
    await expectProblem(
      await start(`${grantUrl(t.id)}?group=remove_external`, 'DELETE', c.headers),
      409,
      'IDP_ADMIN_LAST',
    );
    expect(inGroup(t.subject)).toBe(true);
  });
});

describe('revoke safeguards', () => {
  it('emails every admin and the removed one, naming both', async () => {
    const c = await caller();
    const t = await candidate();
    const other = await caller();
    await start(grantUrl(t.id), 'POST', c.headers);
    const sent = mailed();
    await start(grantUrl(t.id), 'DELETE', c.headers);
    const to = sent.map((m) => m.to);
    expect(to).toEqual(
      expect.arrayContaining([c.user.primaryEmail, other.user.primaryEmail, t.email]),
    );
    expect(sent[0]?.text).toContain(c.user.primaryEmail);
    expect(sent[0]?.text).toContain(t.email);
  });

  it('refuses the fourth revoke in an hour', async () => {
    const c = await caller();
    const targets = [];
    for (let i = 0; i < 4; i++) {
      const t = await candidate();
      await start(grantUrl(t.id), 'POST', c.headers);
      targets.push(t);
    }
    for (const t of targets.slice(0, 3))
      expect((await start(grantUrl(t.id), 'DELETE', c.headers)).status).toBe(200);
    await expectProblem(
      await start(grantUrl(targets[3]?.id ?? ''), 'DELETE', c.headers),
      429,
      'IDP_ADMIN_REVOKE_LIMIT',
    );
    expect(await liveAdminGrant(rig.h.env.DB, targets[3]?.id ?? '')).not.toBeNull();
  });

  it('counts only admins who can sign in as the other admin', async () => {
    const c = await caller();
    const t = await candidate();
    await start(grantUrl(t.id), 'POST', c.headers);
    await run(
      rig.h.env.DB,
      "UPDATE platform_role_grants SET revoked_at = 1, revoked_by = user_id WHERE role = 'platform_admin' AND revoked_at IS NULL AND user_id NOT IN (?, ?)",
      [t.id, c.user.id],
    );
    await run(rig.h.env.DB, 'DELETE FROM auth_identities WHERE user_id = ?', [c.user.id]);
    await expectProblem(await start(grantUrl(t.id), 'DELETE', c.headers), 409, 'IDP_ADMIN_LAST');
  });
});

describe('grant details', () => {
  it('names the granter in the email', async () => {
    const c = await caller();
    const t = await candidate();
    const sent = mailed();
    await start(grantUrl(t.id), 'POST', c.headers);
    expect(sent.some((m) => m.text?.includes(c.user.primaryEmail))).toBe(true);
  });

  it('marks nothing on a dry run', async () => {
    const c = await caller();
    const t = await candidate();
    rig.idp.mode = 'dry_run';
    const res = await start(grantUrl(t.id), 'POST', c.headers);
    expect(await res.json()).toMatchObject({ platformAdmin: true, group: 'queued' });
    expect(await liveAdminGrant(rig.h.env.DB, t.id)).toMatchObject({ idp_group: null });
  });

  it('answers 503 and audits no grant when the group cannot be read', async () => {
    const c = await caller();
    const t = await candidate();
    rig.idp.frozen = true;
    expect((await start(membersUrl, 'POST', c.headers, { userId: t.id })).status).toBe(503);
    expect(
      await first(
        rig.h.env.DB,
        "SELECT id FROM audit_log WHERE action LIKE 'idp.platform_admin_%' AND target_id = ?",
        [t.id],
      ),
    ).toBeNull();
  });

  it('pages the members by cursor', async () => {
    const c = await caller();
    for (let i = 0; i < 101; i++) {
      const u = await candidate();
      await run(
        rig.h.env.DB,
        "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, 1)",
        [f().ids.id(), u.id, c.user.id],
      );
    }
    const page = async (q = '') =>
      (await (await rig.h.call(`${membersUrl}${q}`, { headers: c.headers })).json()) as {
        items: unknown[];
        nextCursor: string | null;
      };
    const total = (
      await all(
        rig.h.env.DB,
        "SELECT id FROM platform_role_grants WHERE role = 'platform_admin' AND revoked_at IS NULL",
      )
    ).length;
    const one = await page();
    expect(one.items).toHaveLength(100);
    expect(one.nextCursor).toBe('100');
    const two = await page('?cursor=100');
    expect(two.items.length).toBeGreaterThanOrEqual(total - 100);
    expect(two.nextCursor).toBeNull();
  });
});

describe('revoked admin authority', () => {
  const rolesOf = async (id: string) =>
    (
      await first<{ last_roles: string }>(
        rig.h.env.DB,
        'SELECT last_roles FROM users WHERE id = ?',
        [id],
      )
    )?.last_roles ?? '';
  const asAdmin = (id: string) =>
    run(rig.h.env.DB, 'UPDATE users SET last_roles = \'["admin","user"]\' WHERE id = ?', [id]);
  const ctxOf = () => createJobContext(rig.h.env, 'idp.test', { clock: rig.h.clock });

  it('drops admin from last_roles: no live admin, no publishing', async () => {
    const c = await caller();
    const t = await candidate();
    await start(grantUrl(t.id), 'POST', c.headers);
    await asAdmin(t.id);
    expect(await mayPublish(rig.h.env.DB, 'org-x', t.id)).toBe(true);
    await start(grantUrl(t.id), 'DELETE', c.headers);
    const roles = await rolesOf(t.id);
    expect(roles).not.toContain('admin');
    expect(await isLiveAdmin(ctxOf(), t.id, roles)).toBe(false);
    expect(await mayPublish(rig.h.env.DB, 'org-x', t.id)).toBe(false);
  });

  it('does the same for a seeded admin removed with remove_external', async () => {
    const c = await caller();
    const t = await candidate();
    await run(
      rig.h.env.DB,
      "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, 0)",
      [f().ids.id(), t.id, c.user.id],
    );
    rig.idp.accounts.get(t.subject)?.roles.add('platform_admin');
    await asAdmin(t.id);
    await start(`${grantUrl(t.id)}?group=remove_external`, 'DELETE', c.headers);
    const roles = await rolesOf(t.id);
    expect(roles).not.toContain('admin');
    expect(await isLiveAdmin(ctxOf(), t.id, roles)).toBe(false);
    expect(await mayPublish(rig.h.env.DB, 'org-x', t.id)).toBe(false);
  });
});

describe('group-only admin removal', () => {
  it('drops admin from last_roles when there is no PassBook grant', async () => {
    const c = await caller();
    const t = await candidate();
    rig.idp.accounts.get(t.subject)?.roles.add('platform_admin');
    await run(rig.h.env.DB, 'UPDATE users SET last_roles = ? WHERE id = ?', [
      '["admin","user"]',
      t.id,
    ]);
    await start(`${grantUrl(t.id)}?group=remove_external`, 'DELETE', c.headers);
    const roles =
      (
        await first<{ last_roles: string }>(
          rig.h.env.DB,
          'SELECT last_roles FROM users WHERE id = ?',
          [t.id],
        )
      )?.last_roles ?? '';
    expect(inGroup(t.subject)).toBe(false);
    expect(
      await isLiveAdmin(
        createJobContext(rig.h.env, 'idp.test', { clock: rig.h.clock }),
        t.id,
        roles,
      ),
    ).toBe(false);
  });
});

describe('drain guards', () => {
  const drain = () => drainIdp(createJobContext(rig.h.env, 'idp.test', { clock: rig.h.clock }));
  async function owed() {
    await run(
      rig.h.env.DB,
      "UPDATE platform_role_grants SET idp_group = 'removed' WHERE revoked_at IS NOT NULL AND idp_group = 'added'",
    );
    const c = await caller();
    const t = await candidate();
    await start(grantUrl(t.id), 'POST', c.headers);
    rig.idp.frozen = true;
    await start(grantUrl(t.id), 'DELETE', c.headers);
    rig.idp.frozen = false;
    rig.h.clock.advance(11 * 60_000);
    return t;
  }

  it('does nothing against a binding without protected members', async () => {
    const t = await owed();
    const health = rig.idp.health.bind(rig.idp);
    rig.idp.health = async () => ({ ...(await health()), features: { protectedMembers: false } });
    await drain();
    expect(inGroup(t.subject)).toBe(true);
  });
});

describe('admin roles follow the grant', () => {
  const drain = () => drainIdp(createJobContext(rig.h.env, 'idp.test', { clock: rig.h.clock }));
  const roleGroups = (subject: string) =>
    [...(rig.idp.accounts.get(subject)?.roles ?? [])]
      .filter((x) => x !== 'platform_admin' && x !== 'users')
      .sort();
  const dirty = (subject: string) =>
    first(rig.h.env.DB, 'SELECT subject FROM idp_dirty WHERE subject = ?', [subject]);

  it('a grant queues the subject, and the next drain adds the six role groups', async () => {
    const c = await caller();
    const t = await candidate();
    await run(rig.h.env.DB, 'DELETE FROM idp_dirty');
    await start(grantUrl(t.id), 'POST', c.headers);
    expect(await dirty(t.subject)).not.toBeNull();
    await drain();
    expect(roleGroups(t.subject)).toEqual([
      'beta',
      'console',
      'developer',
      'personal',
      'staff',
      'support',
    ]);
  });

  it('a revoke queues the subject, and the next drain removes the role groups', async () => {
    const c = await caller();
    const t = await candidate();
    await start(grantUrl(t.id), 'POST', c.headers);
    await drain();
    expect(roleGroups(t.subject)).toHaveLength(6);
    await run(rig.h.env.DB, 'DELETE FROM idp_dirty');
    await start(grantUrl(t.id), 'DELETE', c.headers);
    expect(await dirty(t.subject)).not.toBeNull();
    await drain();
    expect(roleGroups(t.subject)).toEqual([]);
  });
});
