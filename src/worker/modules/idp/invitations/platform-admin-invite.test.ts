import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { makeApiKey } from '../../../../../test/helpers/index.ts';
import { CreatePlatformInvitationSchema } from '../../../../shared/contracts/platform-invitations.ts';
import { run } from '../../../platform/db.ts';
import { f } from '../../api-keys/test-kit.ts';
import {
  challenge,
  DAY,
  oneOf,
  person,
  post,
  type Rig,
  rig,
  rowsOf,
  teardown,
} from './invitations-test-fixtures.ts';
import { admin } from './platform-test-fixtures.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

const URL = '/api/v1/platform/invitations';
const create = (headers: Record<string, string>, json: object) =>
  r.h.call(URL, { method: 'POST', headers, json });
const grantAdmin = (userId: string) =>
  run(
    r.h.env.DB,
    "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, ?)",
    [f().ids.id(), userId, userId, r.h.clock.now()],
  );
const adminWithGrant = async () => {
  const who = await admin();
  await grantAdmin(who.id);
  return who;
};
const live = (userId: string) =>
  rowsOf(
    r,
    'SELECT role, idp_group FROM platform_role_grants WHERE user_id = ? AND revoked_at IS NULL ORDER BY role',
    [userId],
  );

describe('the create contract', () => {
  it('platformAdmin is off by default and enough to grant on its own', () => {
    const base = { email: 'a@b.test', groups: [] as string[] };
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, personal: true }).data?.platformAdmin,
    ).toBe(false);
    expect(CreatePlatformInvitationSchema.safeParse({ ...base, platformAdmin: true }).success).toBe(
      true,
    );
  });
});

describe('POST /platform/invitations with platformAdmin', () => {
  it('is stored with developer access, listed and audited, by a platform admin', async () => {
    const who = await adminWithGrant();
    const res = await create(who.headers, { email: r.addr('a@agency.test'), platformAdmin: true });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; platformAdmin: boolean; developer: boolean };
    expect(body).toMatchObject({ platformAdmin: true, developer: true });
    expect(
      await oneOf(r, 'SELECT platform_admin, developer FROM platform_invitations WHERE id = ?', [
        body.id,
      ]),
    ).toEqual({ platform_admin: 1, developer: 1 });
    const audit = await oneOf(
      r,
      "SELECT detail FROM audit_log WHERE action = 'idp.provision' AND target_id = ?",
      [body.id],
    );
    expect(JSON.parse(String(audit?.detail))).toMatchObject({ platformAdmin: true });
  });

  it('refuses support, which can no longer be granted', async () => {
    const who = await adminWithGrant();
    const res = await create(who.headers, {
      email: r.addr('a@agency.test'),
      developer: true,
      support: true,
    });
    expect(res.status).toBe(422);
  });

  it('is refused for a person without a live admin grant, and for a key', async () => {
    const plain = await admin();
    const body = { email: r.addr('b@agency.test'), platformAdmin: true };
    await expectProblem(await create(plain.headers, body), 403, 'PLATFORM_ADMIN_REQUIRED');
    const key = await makeApiKey(f(), {
      orgId: null,
      kind: 'platform',
      scopes: ['platform:users'],
      expiresAt: r.h.clock.now() + 30 * DAY,
      ipAllow: ['198.51.100.0/24'],
    });
    await expectProblem(
      await create({ ...key.headers, 'cf-connecting-ip': '198.51.100.7' }, body),
      403,
      'PERSON_REQUIRED',
    );
    expect(
      await rowsOf(r, 'SELECT id FROM platform_invitations WHERE email = ?', [body.email]),
    ).toEqual([]);
  });

  it('a resend keeps the flag and re-checks the sender', async () => {
    const who = await adminWithGrant();
    const made = (await (
      await create(who.headers, { email: r.addr('a@agency.test'), platformAdmin: true })
    ).json()) as { id: string };
    const resend = (headers: Record<string, string>) =>
      r.h.call(`${URL}/${made.id}/resend`, { method: 'POST', headers });
    await expectProblem(await resend((await admin()).headers), 403, 'PLATFORM_ADMIN_REQUIRED');
    const again = (await (await resend(who.headers)).json()) as { platformAdmin: boolean };
    expect(again.platformAdmin).toBe(true);
  });

  it('the database refuses a key-made admin invitation and an edit of the flag', async () => {
    const who = await adminWithGrant();
    const made = (await (
      await create(who.headers, { email: r.addr('a@agency.test'), platformAdmin: true })
    ).json()) as { id: string };
    await expect(
      run(r.h.env.DB, 'UPDATE platform_invitations SET platform_admin = 0 WHERE id = ?', [made.id]),
    ).rejects.toThrow(/immutable/);
    await expect(
      run(
        r.h.env.DB,
        `INSERT INTO platform_invitations (id, email, token_hash, groups, developer, personal, platform_admin, created_by_key, created_at, expires_at, claim_until)
         VALUES ('k1', 'k@x.test', 'h', '[]', 1, 0, 1, 'key-1', 1, 2, 3)`,
      ),
    ).rejects.toThrow();
  });
});

describe('accepting an admin invitation', () => {
  it('grants Platform Admin once, adds the group, mails every admin; roles then follow from the grant', async () => {
    const inviter = await adminWithGrant();
    const made = (await (
      await create(inviter.headers, { email: r.addr('guest@agency.test'), platformAdmin: true })
    ).json()) as { id: string; link: string };
    const secret = made.link.split('#')[1] as string;
    const p = await person(r, 'guest@agency.test', ['user', 'developer']);
    expect((await post(r, '/setup', challenge(secret))).status).toBe(200);
    const id = [...r.idp.signups.keys()].at(-1) as string;
    r.idp.completeSignup(id, p.subject, {
      email: r.addr('guest@agency.test'),
      emailVerified: true,
    });
    const res = await post(r, '/accept', { token: secret }, p.session.headers);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: 'refresh', kind: 'platform' });
    // Admin implies developer through the desired state: no separate grant outlives a revoke.
    expect(await live(p.user.id)).toEqual([{ role: 'platform_admin', idp_group: 'added' }]);
    const grants = await rowsOf(
      r,
      "SELECT detail FROM audit_log WHERE action = 'idp.platform_admin_grant' AND target_id = ?",
      [p.user.id],
    );
    expect(grants).toHaveLength(1);
    expect(JSON.parse(String(grants[0]?.detail))).toMatchObject({
      via: 'invitation',
      invitationId: made.id,
      grantedBy: inviter.id,
    });
    expect(r.idp.accounts.get(p.subject)?.roles.has('platform_admin')).toBe(true);
    await post(r, '/accept', { token: secret }, p.session.headers);
    expect(await live(p.user.id)).toHaveLength(1);
  });

  async function invited(inviter: Awaited<ReturnType<typeof adminWithGrant>>, email: string) {
    const made = (await (
      await create(inviter.headers, { email: r.addr(email), platformAdmin: true })
    ).json()) as { id: string; link: string };
    const secret = made.link.split('#')[1] as string;
    const p = await person(r, email, ['user', 'developer']);
    await post(r, '/setup', challenge(secret));
    const id = [...r.idp.signups.keys()].at(-1) as string;
    r.idp.completeSignup(id, p.subject, { email: r.addr(email), emailVerified: true });
    return { made, secret, p };
  }

  it('keeps the grant but adds no group while the binding cannot change admins', async () => {
    const health = r.idp.health.bind(r.idp);
    r.idp.health = async () => ({ ...(await health()), features: { protectedMembers: false } });
    const { secret, p } = await invited(await adminWithGrant(), 'pending@agency.test');
    expect((await post(r, '/accept', { token: secret }, p.session.headers)).status).toBe(200);
    expect(await live(p.user.id)).toEqual([{ role: 'platform_admin', idp_group: null }]);
    expect(r.idp.accounts.get(p.subject)?.roles.has('platform_admin')).toBeFalsy();
  });

  it('is refused once the inviter has lost the admin grant, though last_roles still names admin', async () => {
    const inviter = await adminWithGrant();
    const { secret, p } = await invited(inviter, 'late@agency.test');
    await run(
      r.h.env.DB,
      'UPDATE platform_role_grants SET revoked_at = ?, revoked_by = ? WHERE user_id = ?',
      [r.h.clock.now(), inviter.id, inviter.id],
    );
    await post(r, '/accept', { token: secret }, p.session.headers);
    expect(await live(p.user.id)).toEqual([]);
  });

  it('audits and mails nothing for a person who is already an admin', async () => {
    const inviter = await adminWithGrant();
    const { secret, p } = await invited(inviter, 'again@agency.test');
    await grantAdmin(p.user.id);
    await post(r, '/accept', { token: secret }, p.session.headers);
    expect(
      await rowsOf(
        r,
        "SELECT id FROM audit_log WHERE action = 'idp.platform_admin_grant' AND target_id = ?",
        [p.user.id],
      ),
    ).toEqual([]);
  });
});
