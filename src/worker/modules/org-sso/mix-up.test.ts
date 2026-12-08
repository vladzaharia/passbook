import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MockOidc } from '../../../../test/mock-oidc/index.ts';
import { h, member, setup, teardown } from '../api-keys/test-kit.ts';
import {
  enableSso,
  IDP_A,
  IDP_B,
  idp,
  orgSignIn,
  orgSsoSessions,
  restoreIdps,
  startPath,
} from './sign-in-kit.ts';

let a: MockOidc;
let b: MockOidc;
let slug: string;
let email: string;

beforeEach(async () => {
  await setup();
  a = await idp(IDP_A);
  b = await idp(IDP_B);
  ({ slug } = await enableSso(IDP_A));
  email = (await member('read_only')).user.primaryEmail;
});
afterEach(() => {
  restoreIdps();
  teardown();
});

describe('org sign-on mix-up defence', () => {
  it('refuses a callback whose iss names another issuer', async () => {
    const { res } = await orgSignIn(a, IDP_A, new Map(), { sub: 's', email }, slug, {
      tamperCallback: (u) => u.searchParams.set('iss', IDP_B),
    });
    expect(res.status).toBe(400);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('refuses a callback without iss when the issuer advertises it', async () => {
    const { res } = await orgSignIn(a, IDP_A, new Map(), { sub: 's', email }, slug, {
      tamperCallback: (u) => u.searchParams.delete('iss'),
    });
    expect(res.status).toBe(400);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('refuses a code from a second issuer under the first issuer flow', async () => {
    b.addUser({ sub: 's', email });
    const jar = new Map<string, string>();
    const start = await h.call(startPath(slug), { cookies: jar });
    const loc = new URL(start.headers.get('location') ?? '');
    loc.searchParams.set('login_hint', 's');
    // The second issuer approves its own user and sends the code back with the first flow's state.
    const authz = await b.handle(new Request(loc.toString().replace(IDP_A, 'http://mock')));
    const cb = new URL(authz.headers.get('location') ?? '');
    const res = await h.call(`${cb.pathname}${cb.search}`, { cookies: jar });
    expect(res.status).toBe(400);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('refuses an unknown state', async () => {
    const jar = new Map<string, string>();
    await h.call(startPath(slug), { cookies: jar });
    const res = await h.call(`/auth/org-sso/callback?code=c&state=nope&iss=${IDP_A}`, {
      cookies: jar,
    });
    expect(res.status).toBe(400);
  });
});
