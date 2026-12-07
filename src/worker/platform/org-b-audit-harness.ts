import { expect } from 'vitest';
import {
  fakeAuth,
  fixtures,
  makeEnv,
  makeOrg,
  makeUser,
  type Fixtures,
} from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import { ManualClock } from './clock.ts';
import { all, run } from './db.ts';
import type { AppEnv } from './env.ts';

/** One request of an org-B audit: the path and body may name org B or an org B resource. */
export interface AuditCase {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** The route is refused by the sign-on scope layer (403) before any org lookup, for org A too. */
  scopeRefused?: boolean;
}

export interface AuditWorld {
  env: AppEnv;
  f: Fixtures;
  orgA: string;
  orgB: string;
  userId: string;
  app: ReturnType<typeof createApp>;
  /** An org sign-on session for org A. */
  sso: Record<string, string>;
  /** Rows that exist in org B, so a refusal cannot be a plain missing row. */
  b: { membershipId: string; invitationId: string; brandId: string };
}

/** Org A and org B; the sign-on user is org_admin in both, so only the fence keeps it out of B. */
export async function auditWorld(): Promise<AuditWorld> {
  const fake = fakeAuth();
  const clock = new ManualClock();
  const env = await makeEnv();
  const f = fixtures(env, clock);
  const orgA = (await makeOrg(f)).id;
  const orgB = (await makeOrg(f)).id;
  const userId = (await makeUser(f)).id;
  const now = clock.now();
  const b = { membershipId: '', invitationId: '', brandId: crypto.randomUUID() };
  for (const orgId of [orgA, orgB]) {
    const id = crypto.randomUUID();
    const membershipId = crypto.randomUUID();
    if (orgId === orgB) Object.assign(b, { membershipId, invitationId: id });
    await run(
      env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, orgId, `${id}@x.test`, '["org_admin"]', id, now, now + 3_600_000, now],
    );
    await run(
      env.DB,
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [membershipId, orgId, userId, id, '["org_admin"]', now],
    );
  }
  await run(
    env.DB,
    'INSERT INTO brands (id, org_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    [b.brandId, orgB, 'B brand', now, now],
  );
  fake.bindSessions(env.DB, clock);
  const app = createApp({ stores: fake.stores, clock });
  const sso = fake.orgSso({ scopeOrg: orgA, userId });
  // The first request seeds the session and user rows; later digests then compare like with like.
  await app.request(`/api/v1/orgs/${orgA}/roles`, { headers: sso }, env);
  return { env, f, orgA, orgB, userId, app, sso, b };
}

/** Every table's rows as one string, to prove a refused request wrote nothing. */
export async function dbDigest(db: D1Database): Promise<string> {
  const tables = await all<{ name: string }>(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name",
  );
  const parts: string[] = [];
  for (const { name } of tables) {
    const rows = await all<Record<string, unknown>>(db, `SELECT * FROM "${name}"`);
    parts.push(`${name}:${JSON.stringify(rows)}`);
  }
  return parts.join('\n');
}

/** Runs a request as org A's sign-on session. */
export async function asSso(w: AuditWorld, c: AuditCase): Promise<Response> {
  const headers: Record<string, string> = { ...w.sso };
  if (c.body !== undefined) headers['content-type'] = 'application/json';
  return w.app.request(
    c.path,
    {
      method: c.method,
      headers,
      ...(c.body !== undefined ? { body: JSON.stringify(c.body) } : {}),
    },
    w.env,
  );
}

/** The request as org A's sign-on session: not found, and nothing written. */
export async function expectRefusedInOrgB(w: AuditWorld, c: AuditCase): Promise<void> {
  const before = await dbDigest(w.env.DB);
  const res = await asSso(w, c);
  const text = await res.clone().text();
  const want = c.scopeRefused && res.status === 403 && text.includes('ORG_SSO_SCOPE') ? 403 : 404;
  expect(
    { status: res.status, body: text.slice(0, 200) },
    `${c.method} ${c.path} ${text.slice(0, 200)}`,
  ).toMatchObject({
    status: want,
  });
  expect(await dbDigest(w.env.DB), `${c.method} ${c.path} wrote`).toBe(before);
}
