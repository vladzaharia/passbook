import { expect } from 'vitest';
import {
  type Fixtures,
  fakeAuth,
  fixtures,
  makeEnv,
  makeOrg,
  makeUser,
} from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import { ManualClock } from './clock.ts';
import { all, batch, chunk, run, stmt } from './db.ts';
import type { AppEnv } from './env.ts';
import { seedTwinRows, type TwinRows } from './org-b-audit-seed-test-fixtures.ts';

/** One request of an org-B audit: the path and body may name org B or an org B resource. */
export interface AuditCase {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** The route is refused by the sign-on scope layer (403) before any org lookup, for org A too. */
  scopeRefused?: boolean;
  /** The org A twin is a 404 with this code: the handler ran and found no row (a made-up id, no plan). */
  ownRowMissing?: string;
}

export interface AuditWorld {
  env: AppEnv;
  f: Fixtures;
  orgA: string;
  orgB: string;
  userId: string;
  app: ReturnType<typeof createApp>;
  fake: ReturnType<typeof fakeAuth>;
  /** An org sign-on session for org A. */
  sso: Record<string, string>;
  /** Rows that exist in org B, so a refusal cannot be a plain missing row. */
  b: OrgRows;
  /** The same rows in org A (the membership is another user's, so a twin can delete it). */
  a: OrgRows;
}

export interface OrgRows extends TwinRows {
  membershipId: string;
  invitationId: string;
  brandId: string;
}

/** Org A and org B; the sign-on user is org_admin in both, so only the fence keeps it out of B. */
export async function auditWorld(overrides: Partial<AppEnv> = {}): Promise<AuditWorld> {
  const fake = fakeAuth();
  const clock = new ManualClock();
  const env = await makeEnv(overrides);
  const f = fixtures(env, clock);
  const orgA = (await makeOrg(f)).id;
  const orgB = (await makeOrg(f)).id;
  const userId = (await makeUser(f)).id;
  const now = clock.now();
  const rows = (): OrgRows => ({
    membershipId: crypto.randomUUID(),
    invitationId: crypto.randomUUID(),
    brandId: crypto.randomUUID(),
    devInvitationId: '',
    credentialId: '',
  });
  const a = rows();
  const b = rows();
  const otherUser = (await makeUser(f)).id;
  for (const [orgId, r] of [
    [orgA, a],
    [orgB, b],
  ] as const) {
    const id = crypto.randomUUID();
    const membershipId = crypto.randomUUID();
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
    // The row under test: org B's is the sign-on user's own; org A's is another user's.
    const open = crypto.randomUUID();
    if (orgId === orgB) Object.assign(r, { membershipId, invitationId: id });
    else {
      await run(
        env.DB,
        `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [open, orgId, `${open}@x.test`, '["read_only"]', open, now, now + 3_600_000, now],
      );
      await run(
        env.DB,
        'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [r.membershipId, orgId, otherUser, open, '["read_only"]', now],
      );
      r.invitationId = open;
    }
    await run(
      env.DB,
      'INSERT INTO brands (id, org_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [r.brandId, orgId, `${orgId === orgB ? 'B' : 'A'} brand`, now, now],
    );
    Object.assign(r, await seedTwinRows(env, orgId, r.brandId, userId, now));
  }
  fake.bindSessions(env.DB, clock);
  const app = createApp({ stores: fake.stores, clock });
  const sso = fake.orgSso({ scopeOrg: orgA, userId });
  // The first request seeds the session and user rows; later digests then compare like with like.
  await app.request(`/api/v1/orgs/${orgA}/roles`, { headers: sso }, env);
  return { env, f, orgA, orgB, userId, app, fake, sso, a, b };
}

/** A user who is org_admin of one org only, as a non-sign-on session would be. */
export async function memberOf(w: AuditWorld, orgId: string): Promise<string> {
  const userId = (await makeUser(w.f)).id;
  const inv = crypto.randomUUID();
  const now = Date.now();
  await run(
    w.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [inv, orgId, `${inv}@x.test`, '["org_admin"]', inv, now, now + 3_600_000, now],
  );
  await run(
    w.env.DB,
    'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [crypto.randomUUID(), orgId, userId, inv, '["org_admin"]', now],
  );
  return userId;
}

/** Every table's rows as one string, to prove a refused request wrote nothing. */
export async function dbDigest(db: D1Database): Promise<string> {
  const tables = await all<{ name: string }>(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name",
  );
  const parts: string[] = [];
  for (const group of chunk(tables, 50)) {
    const reads = group.map(({ name }) =>
      stmt(db, `SELECT * FROM "${name.replaceAll('"', '""')}"`),
    );
    const results = await batch(db, reads);
    for (const [index, { name }] of group.entries()) {
      const result = results[index];
      if (!result?.success) throw new Error(`Missing audit rows for ${name}`);
      parts.push(`${name}:${JSON.stringify(result.results)}`);
    }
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

/** Every row refused in org B, reporting all failures together instead of stopping at the first. */
export async function expectAllRefusedInOrgB(w: AuditWorld, rows: AuditCase[]): Promise<void> {
  const failures: string[] = [];
  for (const c of rows) {
    try {
      await expectRefusedInOrgB(w, c);
    } catch (error) {
      failures.push(`${c.method} ${c.path}: ${(error as Error).message.slice(0, 160)}`);
    }
  }
  expect(failures).toEqual([]);
}
