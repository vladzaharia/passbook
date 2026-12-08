import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import * as kit from '../api-keys/test-kit.ts';
import { f, h, member, org } from '../api-keys/test-kit.ts';

const DAY = 86_400_000;
beforeEach(kit.setup);
afterEach(() => {
  vi.restoreAllMocks();
  kit.teardown();
});

const SCOPES = [
  'members:write',
  'org:read',
  'templates:read',
  'passes:read',
  'passes:write',
  'messages:read',
  'messages:write',
  'scans:read',
  'audit:read',
  'logs:read',
  'connections:read',
  'billing:read',
];
const writer = (orgId = org.id) =>
  makeApiKey(f(), { orgId, scopes: SCOPES, expiresAt: h.clock.now() + 30 * DAY });
const base = () => `/api/v1/orgs/${org.id}`;
const invite = (headers: Record<string, string>, email: string) =>
  h.call(`${base()}/invitations`, {
    method: 'POST',
    headers,
    json: { email, roles: ['pass_operator'] },
  });
const patch = (headers: Record<string, string>, id: string, roles: string[]) =>
  h.call(`${base()}/memberships/${id}`, { method: 'PATCH', headers, json: { roles } });
const keyColumns = async (email: string) =>
  first<{ id: string; created_by_key: string | null }>(
    h.env.DB,
    'SELECT id, created_by_key FROM org_invitations WHERE email = ?',
    [email],
  );
const grantedBy = async (userId: string) =>
  first<{ granted_by_key: string | null }>(
    h.env.DB,
    'SELECT granted_by_key FROM org_memberships WHERE user_id = ? AND revoked_at IS NULL',
    [userId],
  );
const detail = async (headers: Record<string, string>, id: string) =>
  (await (await h.call(`/api/v1/api-keys/${id}?orgId=${org.id}`, { headers })).json()) as {
    grants: { members: number; invitations: number };
  };
const revokeKey = (headers: Record<string, string>, id: string, orgId: string, grants = false) =>
  h.call(`/api/v1/api-keys/${id}?orgId=${orgId}${grants ? '&grants=revoke' : ''}`, {
    method: 'DELETE',
    headers,
  });

async function accept(email: string) {
  const text = h.mail.at(-1)?.text ?? '';
  const token = new URL(
    text.match(/https?:\/\/[^\s<>"']+\/invite#[^\s<>"']+/)?.[0] ?? '',
  ).hash.slice(1);
  const person = await makeUser(f(), { primaryEmail: email });
  const session = await makeSession(f(), { userId: person.id, roles: ['user'] });
  const res = await h.call('/api/v1/orgs/invitations/accept', {
    method: 'POST',
    headers: session.headers,
    json: { token },
  });
  expect(res.status).toBe(200);
  return person.id;
}

describe('which key added a member', () => {
  it('records the key on its invitation and on the membership once accepted', async () => {
    const k = await writer();
    expect((await invite(k.headers, 'by-key@a.test')).status).toBe(201);
    expect((await keyColumns('by-key@a.test'))?.created_by_key).toBe(k.id);
    const userId = await accept('by-key@a.test');
    expect((await grantedBy(userId))?.granted_by_key).toBe(k.id);
  });

  it('leaves a session invitation and its membership without a key', async () => {
    const admin = await member('org_admin');
    expect((await invite(admin.session.headers, 'by-person@a.test')).status).toBe(201);
    expect((await keyColumns('by-person@a.test'))?.created_by_key).toBeNull();
    const userId = await accept('by-person@a.test');
    expect((await grantedBy(userId))?.granted_by_key).toBeNull();
  });

  it('records the key on a role replace, and not for a session', async () => {
    const k = await writer();
    const admin = await member('org_admin');
    const byKey = await member('pass_operator');
    const byPerson = await member('pass_operator');
    expect((await patch(k.headers, byKey.membershipId, ['read_only'])).status).toBe(200);
    expect((await patch(admin.session.headers, byPerson.membershipId, ['read_only'])).status).toBe(
      200,
    );
    expect((await grantedBy(byKey.user.id))?.granted_by_key).toBe(k.id);
    expect((await grantedBy(byPerson.user.id))?.granted_by_key).toBeNull();
  });

  it('carries the key onto a resend by a key, and writes none for a session resend', async () => {
    const k = await writer();
    const admin = await member('org_admin');
    await invite(k.headers, 'resent@a.test');
    const first1 = await keyColumns('resent@a.test');
    const res = await h.call(`${base()}/invitations/${first1?.id}/resend`, {
      method: 'POST',
      headers: k.headers,
    });
    expect(res.status).toBe(201);
    const second = (await res.json()) as { id: string };
    const bySession = await h.call(`${base()}/invitations/${second.id}/resend`, {
      method: 'POST',
      headers: admin.session.headers,
    });
    expect(bySession.status).toBe(201);
    const rows = await all<{ created_by_key: string | null }>(
      h.env.DB,
      'SELECT created_by_key FROM org_invitations WHERE email = ? ORDER BY created_at, rowid',
      ['resent@a.test'],
    );
    expect(rows.map((r) => r.created_by_key)).toEqual([k.id, k.id, null]);
  });
});

describe('revoking a key with its grants', () => {
  async function seeded() {
    const k = await writer();
    const admin = await member('org_admin');
    const operator = await member('pass_operator');
    await patch(k.headers, operator.membershipId, ['read_only']);
    await invite(k.headers, 'pending@a.test');
    return { k, admin, operator };
  }
  const state = async (keyId: string) => ({
    members: (
      await first<{ n: number }>(
        h.env.DB,
        'SELECT count(*) AS n FROM org_memberships WHERE org_id = ? AND revoked_at IS NULL AND granted_by_key = ?',
        [org.id, keyId],
      )
    )?.n,
    invitations: (
      await first<{ n: number }>(
        h.env.DB,
        'SELECT count(*) AS n FROM org_invitations WHERE created_by_key = ? AND accepted_at IS NULL AND revoked_at IS NULL',
        [keyId],
      )
    )?.n,
  });

  it('reports the grants on the key detail', async () => {
    const { k, admin } = await seeded();
    expect((await detail(admin.session.headers, k.id)).grants).toEqual({
      members: 1,
      invitations: 1,
    });
  });

  it('leaves the grants alone without the parameter', async () => {
    const { k, admin } = await seeded();
    const res = await revokeKey(admin.session.headers, k.id, org.id);
    expect(await res.json()).toEqual({ ok: true });
    expect(await state(k.id)).toEqual({ members: 1, invitations: 1 });
  });

  it('removes the members and pending invitations with grants=revoke, audited as the caller', async () => {
    const { k, admin } = await seeded();
    const res = await revokeKey(admin.session.headers, k.id, org.id, true);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      grants: { revokedMembers: 1, revokedInvitations: 1, skipped: 0 },
    });
    expect(await state(k.id)).toEqual({ members: 0, invitations: 0 });
    const audits = await all<{ action: string; actor_type: string; actor_id: string }>(
      h.env.DB,
      "SELECT action, actor_type, actor_id FROM audit_log WHERE org_id = ? AND action IN ('org_membership.revoke', 'org_invitation.revoke')",
      [org.id],
    );
    expect(audits.map((a) => a.action).sort()).toEqual([
      'org_invitation.revoke',
      'org_membership.revoke',
    ]);
    for (const a of audits)
      expect(a).toMatchObject({ actor_type: 'user', actor_id: admin.user.id });
  });

  it('never touches another org', async () => {
    const { k, admin } = await seeded();
    const now = h.clock.now();
    const user = await makeUser(f());
    await run(
      h.env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, created_by_key)
       VALUES ('inv-b', ?, 'b@b.test', '["read_only"]', 'hash-b', ?, ?, ?)`,
      [kit.other.id, now, now + DAY, k.id],
    );
    await run(
      h.env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES ('inv-b2', ?, 'b2@b.test', '["read_only"]', 'hash-b2', ?, ?, ?)`,
      [kit.other.id, now, now + DAY, now],
    );
    await run(
      h.env.DB,
      `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at, granted_by_key)
       VALUES ('mem-b', ?, ?, 'inv-b2', '["read_only"]', ?, ?)`,
      [kit.other.id, user.id, now, k.id],
    );
    await revokeKey(admin.session.headers, k.id, org.id, true);
    expect(
      await first(
        h.env.DB,
        'SELECT 1 AS n FROM org_invitations WHERE id = ? AND revoked_at IS NULL',
        ['inv-b'],
      ),
    ).not.toBeNull();
    expect(
      await first(
        h.env.DB,
        'SELECT 1 AS n FROM org_memberships WHERE id = ? AND revoked_at IS NULL',
        ['mem-b'],
      ),
    ).not.toBeNull();
  });
});
