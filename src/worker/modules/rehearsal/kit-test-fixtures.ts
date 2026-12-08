import { beforeAll } from 'vitest';
import { fixtures, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import type { OrgRole } from '../../../shared/contracts/org-membership.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { bakedEnv } from '../templates/blueprint-env-fixtures.ts';
import { defaultRegistry } from './registry.ts';
import { makeKit } from './service.ts';

/** Shared setup for the kit piece tests: a blueprint env, orgs, people, and a kit call. */
export function kitHarness(lesson: string, full: string[]) {
  let k: Awaited<ReturnType<typeof bakedEnv>>;
  beforeAll(async () => {
    k = await bakedEnv();
    await k.sync();
  });

  /** A fresh pair of orgs per test: the kit env is built once. */
  async function orgs() {
    const f = fixtures(k.env, k.clock);
    return { org: await makeOrg(f), other: await makeOrg(f) };
  }

  async function person(orgId: string, role: OrgRole, mode: 'test' | 'live' = 'test') {
    const f = fixtures(k.env, k.clock);
    const user = await makeUser(f);
    const invitationId = f.ids.id();
    const now = k.clock.now();
    await run(
      k.env.DB,
      `INSERT INTO org_invitations
        (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
      [
        invitationId,
        orgId,
        JSON.stringify([role]),
        f.ids.token(),
        now,
        now + 3600_000,
        now,
        user.id,
      ],
    );
    await run(
      k.env.DB,
      `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [f.ids.id(), orgId, user.id, invitationId, JSON.stringify([role]), now],
    );
    const s = await makeSession(f, { userId: user.id, roles: ['user', 'console'] });
    const resolved = await createSessionStore(k.env, k.clock).resolve(s.cookieValue);
    if (!resolved) throw new Error('No session.');
    return { ...resolved, mode } as SessionAuth;
  }

  const ctx = () => createServiceContext(k.env, { clock: k.clock });
  const kit = (auth: SessionAuth, orgId: string, pieces: string[] = full) =>
    makeKit(ctx(), auth, orgId, lesson, pieces, defaultRegistry);
  const count = async (table: string, orgId: string, extra = '') =>
    (
      await k.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id = ? ${extra}`)
        .bind(orgId)
        .first<{ n: number }>()
    )?.n;
  return {
    get k() {
      return k;
    },
    orgs,
    person,
    ctx,
    kit,
    count,
  };
}
