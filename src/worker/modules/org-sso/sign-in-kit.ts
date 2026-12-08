import {
  createMockOidc,
  type MockOidc,
  type MockOidcUser,
} from '../../../../test/mock-oidc/index.ts';
import { first, run } from '../../platform/db.ts';
import { h, member, org } from '../api-keys/test-kit.ts';
import { resetOidcClientCaches } from '../auth/oidc-client.ts';
import type { Jar } from '../auth/test-support.ts';

export const IDP_A = 'https://idp-a.test';
export const IDP_B = 'https://idp-b.test';
export const CLIENT = 'client-1';

const restores: { restore(): void }[] = [];

/** A second (or first) org identity provider on the mocked fetch. */
export async function idp(issuer: string, clientId = CLIENT): Promise<MockOidc> {
  await resetOidcClientCaches(issuer);
  const mock = await createMockOidc({ issuer, clientId, now: () => h.clock.now() });
  restores.push(mock.install(globalThis.fetch));
  return mock;
}

export function restoreIdps() {
  while (restores.length) restores.pop()?.restore();
}

/** Configures the org on `issuer`, makes its domain current and enables it. Returns the org's slug. */
export async function enableSso(issuer = IDP_A, domains = ['example.com']) {
  await run(
    h.env.DB,
    `DELETE FROM org_sso_domains WHERE domain IN (${domains.map(() => '?').join(',')})`,
    domains,
  );
  const admin = (await member('org_admin')).session.headers;
  const res = await h.call(`/api/v1/orgs/${org.id}/sso`, {
    method: 'PUT',
    headers: admin,
    json: { issuer, clientId: CLIENT, clientSecret: 'secret-value', domains },
  });
  if (res.status !== 200) throw new Error(`put sso ${res.status}`);
  const now = h.clock.now();
  await run(
    h.env.DB,
    'UPDATE org_sso_domains SET verified_at = ?, last_checked_at = ?, last_ok_at = ? WHERE org_id = ?',
    [now, now, now, org.id],
  );
  await run(h.env.DB, "UPDATE org_sso_configs SET state = 'enabled' WHERE org_id = ?", [org.id]);
  return { slug: org.slug, admin };
}

/** An invited, not yet accepted address (the only way an account is made). */
export async function invite(email: string) {
  const id = crypto.randomUUID();
  const now = h.clock.now();
  await run(
    h.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at)
     VALUES (?, ?, ?, '["read_only"]', ?, ?, ?)`,
    [id, org.id, email, `h-${id}`, now, now + 3_600_000],
  );
}

export const startPath = (slug: string, query = '') => `/auth/org-sso/${slug}/start${query}`;

/** start -> the provider's authorize (approves `user`) -> callback. Returns each step's response. */
export async function orgSignIn(
  mock: MockOidc,
  issuer: string,
  jar: Jar,
  user: MockOidcUser,
  slug: string,
  opts: { tamperCallback?: (u: URL) => void; startUrl?: string } = {},
) {
  mock.addUser(user);
  const start = await h.call(opts.startUrl ?? startPath(slug), { cookies: jar });
  const loc = new URL(start.headers.get('location') ?? 'http://none');
  loc.searchParams.set('login_hint', user.sub);
  const authz = await mock.handle(new Request(loc.toString().replace(issuer, 'http://mock')));
  const cb = new URL(authz.headers.get('location') ?? 'http://none');
  opts.tamperCallback?.(cb);
  const res = await h.call(`${cb.pathname}${cb.search}`, { cookies: jar });
  return { start, res, cb };
}

export const orgSsoSessions = (userId?: string) =>
  userId
    ? first<{ n: number }>(
        h.env.DB,
        "SELECT COUNT(*) AS n FROM sessions WHERE amr = 'org_sso' AND scope_org_id = ? AND user_id = ?",
        [org.id, userId],
      )
    : first<{ n: number }>(
        h.env.DB,
        "SELECT COUNT(*) AS n FROM sessions WHERE amr = 'org_sso' AND scope_org_id = ?",
        [org.id],
      );

/** start -> authorize, stopping before the callback. Returns the callback path to send later. */
export async function begin(
  mock: MockOidc,
  issuer: string,
  jar: Jar,
  user: MockOidcUser,
  slug: string,
) {
  mock.addUser(user);
  const start = await h.call(startPath(slug), { cookies: jar });
  const loc = new URL(start.headers.get('location') ?? 'http://none');
  loc.searchParams.set('login_hint', user.sub);
  const authz = await mock.handle(new Request(loc.toString().replace(issuer, 'http://mock')));
  const cb = new URL(authz.headers.get('location') ?? 'http://none');
  return `${cb.pathname}${cb.search}`;
}
