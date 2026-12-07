import { beforeAll, describe, expect, it } from 'vitest';
import {
  fakeAuth,
  fixtures,
  makeEnv,
  makeOrg,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { mintOrgScimToken } from './token-service.ts';

const fake = fakeAuth();
const clock = new ManualClock();
let env: AppEnv;
const app = createApp({ stores: fake.stores, clock });

beforeAll(async () => {
  env = await makeEnv();
  fake.bindSessions(env.DB, clock);
});

const sessionRevoked = async (scopeOrg: string, userId: string) =>
  (
    await first<{ revoked_at: number | null }>(
      env.DB,
      'SELECT revoked_at FROM sessions WHERE user_id = ? AND scope_org_id = ?',
      [userId, scopeOrg],
    )
  )?.revoked_at ?? null;

describe('SCIM deactivation and removal end org sign-on sessions', () => {
  for (const how of ['deactivate', 'delete'] as const) {
    it(`${how} ends that org's org_sso session and leaves other orgs alone`, async () => {
      const f = fixtures(env, clock);
      const org = await makeOrg(f, { preset: 'legacy' });
      const other = await makeOrg(f, { preset: 'legacy' });
      const person = await makeUser(f);
      const { token, baseUrl } = await mintOrgScimToken(
        createServiceContext(env, { clock }),
        { type: 'user', id: 'admin-1' },
        org.id,
        'https://wallet.test',
      );
      const inv = f.ids.id();
      await run(
        env.DB,
        'INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [inv, org.id, person.primaryEmail, '["read_only"]', f.ids.token(), 1, 1e9, 1],
      );
      await run(
        env.DB,
        'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [f.ids.id(), org.id, person.id, inv, '["read_only"]', clock.now()],
      );
      await makeSession(f, { userId: person.id, amr: 'org_sso', scopeOrg: org.id });
      await makeSession(f, { userId: person.id, amr: 'org_sso', scopeOrg: other.id });
      const call = (method: string, path: string, body?: unknown) =>
        app.request(
          `${baseUrl}${path}`,
          {
            method,
            headers: {
              authorization: `Bearer ${token}`,
              ...(body === undefined ? {} : { 'content-type': 'application/scim+json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          },
          env,
        );
      const made = (await (
        await call('POST', '/Users', {
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
          userName: person.primaryEmail,
          active: true,
        })
      ).json()) as { id: string };
      const res =
        how === 'delete'
          ? await call('DELETE', `/Users/${made.id}`)
          : await call('PATCH', `/Users/${made.id}`, {
              schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
              Operations: [{ op: 'Replace', path: 'active', value: 'False' }],
            });
      expect(res.status).toBeLessThan(300);
      expect(await sessionRevoked(org.id, person.id)).not.toBeNull();
      expect(await sessionRevoked(other.id, person.id)).toBeNull();
    });
  }
});
