import { createApp } from '../../app.ts';
import { denyAllStores, SESSION_COOKIE } from '../../platform/auth.ts';
import { run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createUser } from '../auth/account-claims.ts';
import { createSession, createSessionStore, resolveSession } from '../auth/sessions.ts';

export async function profileOwner(ctx: ServiceContext, admin = false) {
  const { env, clock } = ctx;
  const owner = await createUser(ctx, `person-${ctx.ids.id()}@example.test`, 'Sign in name');
  await run(
    env.DB,
    "INSERT INTO auth_identities(provider,subject,user_id,created_at) VALUES ('pocketid',?,?,?)",
    [owner.id, owner.id, clock.now()],
  );
  async function login(
    amr: 'magic_link' | 'oidc' = 'oidc',
    client: 'web' | 'app' = 'web',
    authTime = clock.now(),
  ) {
    const session = await createSession(ctx, {
      userId: owner.id,
      roles: admin ? ['user', 'admin'] : ['user'],
      amr,
      client,
      authTime,
      ipPrefix: null,
      userAgent: null,
    });
    return {
      cookie: `${SESSION_COOKIE}=${session.cookieValue}`,
      'x-csrf-token': session.csrfSecret,
      'sec-fetch-site': 'same-origin',
    };
  }
  const headers = await login();
  const principal = await resolveSession(
    env,
    clock,
    headers.cookie.slice(SESSION_COOKIE.length + 1),
  );
  if (!principal) throw new Error('Test profile session was not issued');
  return { owner, login, headers, principal };
}

export async function profileHttp(ctx: ServiceContext) {
  const account = await profileOwner(ctx);
  const app = createApp({
    clock: ctx.clock,
    stores: { ...denyAllStores, sessions: createSessionStore(ctx.env, ctx.clock) },
  });
  const url = 'https://wallet.test/api/v1/me/profile';
  const get = (headers: Record<string, string> = account.headers) =>
    app.request(url, { headers }, ctx.env);
  const patch = (
    body: unknown,
    etag: string,
    key: string,
    headers: Record<string, string> = account.headers,
  ) =>
    app.request(
      url,
      {
        method: 'PATCH',
        headers: {
          ...headers,
          'content-type': 'application/json',
          'if-match': etag,
          'idempotency-key': key,
        },
        body: JSON.stringify(body),
      },
      ctx.env,
    );
  const activity = (suffix = '') =>
    app.request(`${url}/activity${suffix}`, { headers: account.headers }, ctx.env);
  const history = (headers: Record<string, string> = account.headers, field = 'preferred_name') =>
    app.request(`${url}/history?field=${field}`, { headers }, ctx.env);
  return { ...account, get, patch, activity, history, app, url };
}
