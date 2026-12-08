import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import * as kit from '../api-keys/test-kit.ts';
import { f, h, member, org } from '../api-keys/test-kit.ts';

const DAY = 86_400_000;
beforeEach(kit.setup);
afterEach(() => {
  vi.restoreAllMocks();
  kit.teardown();
});

const base = () => `/api/v1/orgs/${org.id}`;

describe('grants across a rotation', () => {
  it('counts and revokes what an earlier key of the lineage added', async () => {
    const admin = await member('org_admin');
    const old = await makeApiKey(f(), {
      orgId: org.id,
      scopes: ['members:write', 'org:read', 'api-keys:write'],
      expiresAt: h.clock.now() + 30 * DAY,
    });
    const email = 'lineage@a.test';
    expect(
      (
        await h.call(`${base()}/invitations`, {
          method: 'POST',
          headers: old.headers,
          json: { email, roles: ['pass_operator'] },
        })
      ).status,
    ).toBe(201);
    const token = new URL(
      (h.mail.at(-1)?.text ?? '').match(/https?:\/\/[^\s<>"']+\/invite#[^\s<>"']+/)?.[0] ?? '',
    ).hash.slice(1);
    const person = await makeUser(f(), { primaryEmail: email });
    const s = await makeSession(f(), { userId: person.id, roles: ['user'] });
    expect(
      (
        await h.call('/api/v1/orgs/invitations/accept', {
          method: 'POST',
          headers: s.headers,
          json: { token },
        })
      ).status,
    ).toBe(200);

    const rot = await h.call(`/api/v1/api-keys/${old.id}/rotate`, {
      method: 'POST',
      headers: admin.session.headers,
      json: { orgId: org.id },
    });
    expect(rot.status).toBe(201);
    const next = ((await rot.json()) as { key: { id: string } }).key;

    const res = await h.call(`/api/v1/api-keys/${next.id}?orgId=${org.id}`, {
      headers: admin.session.headers,
    });
    const body = (await res.json()) as { grants: { members: number } };
    expect(body.grants.members).toBe(1);

    const del = await h.call(`/api/v1/api-keys/${next.id}?orgId=${org.id}&grants=revoke`, {
      method: 'DELETE',
      headers: admin.session.headers,
    });
    expect(del.status).toBe(200);
    expect(
      await first(
        h.env.DB,
        'SELECT 1 AS n FROM org_memberships WHERE user_id = ? AND revoked_at IS NULL',
        [person.id],
      ),
    ).toBeNull();
  });
});
