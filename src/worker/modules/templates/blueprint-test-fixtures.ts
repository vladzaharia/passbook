import {
  type Fixtures,
  fixtures,
  makeOrg,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import type { OrgRole } from '../../../shared/contracts/org-membership.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import type { ManualClock } from '../../platform/clock.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { bakedEnv } from './blueprint-env-fixtures.ts';

const ORIGIN = 'https://wallet.test';

export interface BlueprintKit {
  env: AppEnv;
  f: Fixtures;
  clock: ManualClock;
  org: { id: string };
  other: { id: string };
  henrys: { id: string };
  /** A platform administrator who is org admin of every org here. */
  admin: Record<string, string>;
  /** A session with these org roles in `orgId`. */
  member(
    orgId: string,
    roles: OrgRole[],
  ): Promise<{ userId: string; headers: Record<string, string> }>;
  call(
    path: string,
    init?: RequestInit,
    headers?: Record<string, string>,
  ): Promise<Response> | Response;
  post(path: string, body: unknown, headers?: Record<string, string>): Promise<Response> | Response;
}

export async function blueprintKit(): Promise<BlueprintKit> {
  const { env, clock, sync } = await bakedEnv();
  const f = fixtures(env, clock);
  const app = createApp({
    stores: { ...denyAllStores, sessions: createSessionStore(env, clock) },
    clock,
  });
  const org = await makeOrg(f);
  const other = await makeOrg(f);
  const henrys = await makeOrg(f, { slug: 'henrys', name: 'Henry’s Gymnasium' });
  const join = async (userId: string, orgId: string, roles: OrgRole[]) => {
    const invitationId = f.ids.id();
    const now = clock.now();
    await run(
      env.DB,
      `INSERT INTO org_invitations
        (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
      [invitationId, orgId, JSON.stringify(roles), f.ids.token(), now, now + 3600_000, now, userId],
    );
    await run(
      env.DB,
      `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [f.ids.id(), orgId, userId, invitationId, JSON.stringify(roles), now],
    );
  };
  const adminId = (await makeUser(f)).id;
  await join(adminId, org.id, ['org_admin']);
  await join(adminId, other.id, ['org_admin']);
  await join(adminId, henrys.id, ['org_admin']);
  const admin = (await makeSession(f, { userId: adminId, roles: ['admin', 'user'] })).headers;
  await sync();
  const call = (path: string, init: RequestInit = {}, headers = admin) =>
    app.request(
      `${ORIGIN}/api/v1/templates${path}`,
      { ...init, headers: { ...headers, ...init.headers } },
      env,
    );
  return {
    env,
    f,
    clock,
    org,
    other,
    henrys,
    admin,
    async member(orgId, roles) {
      const userId = (await makeUser(f)).id;
      await join(userId, orgId, roles);
      return { userId, headers: (await makeSession(f, { userId, roles: ['user'] })).headers };
    },
    call,
    post: (path, body, headers = admin) =>
      call(
        path,
        {
          method: 'POST',
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' },
        },
        headers,
      ),
  };
}
