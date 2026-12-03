import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtures, makeUser } from '../../../../test/helpers/index.ts';
import { SameOriginAuthPath } from '../../../shared/contracts/sign-in.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSession } from './sessions.ts';
import { providerForSession } from './sign-in-providers/index.ts';
import { harness, type Jar, type TestHarness } from './test-support.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

type Amr = 'oidc' | 'magic_link' | 'breakglass';
async function jarOf(amr: Amr): Promise<Jar> {
  const user = await makeUser(fixtures(h.env));
  const session = await createSession(createServiceContext(h.env), {
    userId: user.id,
    roles: ['admin'],
    amr,
    ipPrefix: null,
    userAgent: null,
  });
  return new Map([[SESSION_COOKIE, session.cookieValue]]);
}
const go = (query: string, cookies?: Jar) => h.call(`/auth/sign-in/continue${query}`, { cookies });

describe('providerForSession', () => {
  it.each(['oidc', 'magic_link', 'breakglass'] as const)(
    'is Polaris ID for a %s session',
    async (amr) => {
      const p = await providerForSession(createServiceContext(h.env), { amr });
      expect(p.id).toBe('pocketid');
      expect(SameOriginAuthPath.safeParse(p.startPath('/admin')).success).toBe(true);
      expect(SameOriginAuthPath.safeParse(p.startPath(null)).success).toBe(true);
    },
  );
});

describe('GET /auth/sign-in/continue', () => {
  it('sends a signed-in session to its provider, keeping next', async () => {
    const res = await go('?next=%2Fadmin%2Fpasses', await jarOf('oidc'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/auth/oidc/start?next=%2Fadmin%2Fpasses');
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('sends a signed-out caller to /login with next', async () => {
    const res = await go('?next=%2Fadmin');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login?next=%2Fadmin');
    expect((await go('')).headers.get('location')).toBe('/login');
  });

  it.each([
    '//evil.example',
    'https://evil.example/x',
    '/\\evil.example',
    '%2F%2Fevil.example',
    '%5C%5Cevil.example',
    'javascript:alert(1)',
  ])('drops hostile next %s', async (next) => {
    const signedOut = await go(`?next=${encodeURIComponent(next)}`);
    const signedIn = await go(`?next=${encodeURIComponent(next)}`, await jarOf('oidc'));
    const raw = await go(`?next=${next}`, await jarOf('oidc'));
    expect(signedOut.headers.get('location')).toBe('/login');
    for (const res of [signedIn, raw]) {
      expect(res.headers.get('location')).toBe('/auth/oidc/start');
    }
  });

  it('gives an email-link session the Polaris ID start, never an operator session', async () => {
    const jar = await jarOf('magic_link');
    const res = await go('?next=%2Fadmin', jar);
    expect(res.headers.get('location')).toBe('/auth/oidc/start?next=%2Fadmin');
    expect(res.headers.getSetCookie().filter((c) => c.startsWith(`${SESSION_COOKIE}=`))).toEqual(
      [],
    );
  });
});
