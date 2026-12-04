import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { type BrowserContext, expect, type Page } from '@playwright/test';
import { type Role, saveState } from './auth.ts';

/** Mock OIDC subjects by role (test/mock-oidc/server.ts); the mock signs in whichever `login_hint` names. */
const SUBJECT = { admin: 'e2e-admin', user: 'e2e-user' } as const;

/**
 * Swaps the page's session for a copy whose sign-in time is unknown, which the step-up check always
 * treats as stale. A session's auth_time cannot be updated (a trigger forbids it), so this adds a row.
 * Local database only.
 */
export async function goStale(page: Page): Promise<void> {
  const cookies = await page.context().cookies();
  const sid = cookies.find((c) => c.name === '__Host-wallet_sid');
  if (!sid) throw new Error('No session cookie to copy');
  const token = `e2e-stale-${randomBytes(16).toString('hex')}`;
  const hash = createHash('sha256').update(token).digest('hex');
  const old = createHash('sha256').update(sid.value).digest('hex');
  execFileSync(
    'npx',
    [
      'wrangler',
      'd1',
      'execute',
      'wallet-platform',
      '--local',
      '--persist-to',
      '.wrangler/e2e-state',
      '--command',
      `INSERT INTO sessions (id_hash, user_id, amr, roles, csrf_secret, created_at, last_seen_at, idle_expires_at, expires_at, ip_prefix, user_agent, auth_time)
       SELECT '${hash}', user_id, amr, roles, csrf_secret, created_at, last_seen_at, idle_expires_at, expires_at, ip_prefix, user_agent, NULL
       FROM sessions WHERE id_hash = '${old}'`,
    ],
    { stdio: 'pipe' },
  );
  await page.context().addCookies([{ ...sid, value: token }]);
}

/**
 * Picks who the mock signs in on every sign-in the context starts, popups included, and which way:
 * `as` a different account (the wrong-account case), or `ignoreMaxAge` so auth_time stays old (not fresh).
 * Rewrites the 302 from /auth/oidc/start, as helpers/auth.ts does for one page.
 */
export async function routeSignIn(
  context: BrowserContext,
  options: { as?: keyof typeof SUBJECT; ignoreMaxAge?: boolean } = {},
): Promise<void> {
  await context.route('**/auth/oidc/start*', async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const target = response.headers().location;
    if (!target) return route.fulfill({ response });
    const location = new URL(target);
    location.searchParams.set('login_hint', SUBJECT[options.as ?? 'admin']);
    if (options.ignoreMaxAge) location.searchParams.set('mock_ignore_max_age', '1');
    return route.fulfill({
      response,
      headers: { ...response.headers(), location: location.toString() },
    });
  });
}

/** The signed-in person's id, as the page's own session answers it. */
export async function sessionUserId(page: Page): Promise<string> {
  const res = await page.request.get('/api/v1/session');
  const body = (await res.json()) as { authenticated: boolean; user?: { id: string } };
  expect(body.authenticated).toBe(true);
  return body.user?.id as string;
}

/** A new sign-in ends the old sessions, so keep the stored state of the role following it. */
export const keepSignedIn = (page: Page, role: Role) => saveState(page, role);
