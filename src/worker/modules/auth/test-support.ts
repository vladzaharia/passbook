import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { createMockOidc, type MockOidc } from '../../../../test/mock-oidc/index.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { ManualClock } from '../../platform/clock.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { insertGrant } from '../idp/repo-role-grants.ts';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { createSessionStore } from './sessions.ts';

export const ORIGIN = 'https://passbook.mobile';
export const ISSUER = 'https://id.test';
export const CLIENT_ID = 'wallet-test';

export interface SentMail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * A pass with an approved release that waits for `email`, which attaching can transfer. Passes
 * inserted as bare rows have no release, so a transfer refuses them.
 */
export async function waitingPass(email: string) {
  const kit = await setupKit();
  // The keyset initializes only while no credential reference exists, so it comes first.
  await ensureCredentialRefKeyset(kit.env.DB, kit.env);
  return kit.pass({ holderEmail: email });
}

/** Rate-limit binding that allows `max` calls per key, then refuses. */
export function fakeLimiter(max: number) {
  const seen = new Map<string, number>();
  return {
    calls: seen,
    async limit({ key }: { key: string }) {
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return { success: n <= max };
    },
  };
}

export interface TestHarness {
  env: AppEnv;
  mail: SentMail[];
  oidc: MockOidc;
  clock: ManualClock;
  turnstileOk: { value: boolean };
  /** Action the fake siteverify reports; only checked when the env has a non-test Turnstile secret. */
  turnstileAction: { value: string };
  /** Siteverify calls the fake has answered. */
  turnstileCalls: { value: number };
  /** Sends a request through the real app and settles any waitUntil work before returning. */
  call(
    path: string,
    init?: RequestInit & { cookies?: Jar; json?: unknown; bare?: boolean },
  ): Promise<Response>;
  restore(): void;
}

export type Jar = Map<string, string>;

export function jarHeader(jar: Jar): string {
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}

export function absorb(jar: Jar, res: Response): void {
  for (const line of res.headers.getSetCookie()) {
    const [pair = '', ...attrs] = line.split(';');
    const eq = pair.indexOf('=');
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const expired = attrs.some((a) => /^\s*max-age=0/i.test(a)) || value === '';
    if (expired) jar.delete(name);
    else jar.set(name, value);
  }
}

export async function harness(
  overrides: Partial<AppEnv> = {},
  options: { clock?: ManualClock; publicClient?: boolean } = {},
): Promise<TestHarness> {
  await resetOidcClientCaches(ISSUER);
  const mail: SentMail[] = [];
  const clock = options.clock ?? new ManualClock(TEST_NOW);
  const oidc = await createMockOidc({
    issuer: ISSUER,
    clientId: overrides.OIDC_CLIENT_ID ?? CLIENT_ID,
    publicClient: options.publicClient,
    now: () => clock.now(),
  });
  const turnstileOk = { value: true };
  const turnstileAction = { value: 'magic_request' };
  const turnstileCalls = { value: 0 };
  const env = await makeEnv({
    OIDC_ISSUER: ISSUER,
    OIDC_CLIENT_ID: CLIENT_ID,
    OIDC_CLIENT_SECRET: 'secret',
    OIDC_PLATFORM_ADMIN_GROUP: 'wallet_admins',
    OIDC_ADMIN_GROUP: 'wallet_org_admins',
    OIDC_DEVELOPER_GROUP: 'passbook_developers',
    OIDC_PERSONAL_GROUP: 'passbook_personal',
    OIDC_BETA_GROUP: 'passbook_beta',
    OIDC_USER_GROUP: 'wallet_users',
    EMAIL: {
      send: async (m: { to: string; subject: string; html: string; text: string }) => {
        mail.push({ to: m.to, subject: m.subject, html: m.html, text: m.text });
        return { messageId: `m-${mail.length}` };
      },
    } as unknown as AppEnv['EMAIL'],
    RL_LOGIN: fakeLimiter(1000) as unknown as RateLimit,
    RL_MAGIC_LINK: fakeLimiter(1000) as unknown as RateLimit,
    RL_API_KEY: fakeLimiter(1000) as unknown as RateLimit,
    RL_PUBLIC_ASSET: fakeLimiter(1000) as unknown as RateLimit,
    RL_REFRESH: fakeLimiter(1000) as unknown as RateLimit,
    ...overrides,
  });
  const installed = oidc.install(async (input, init) => {
    const url = new Request(input, init).url;
    if (url.startsWith('https://challenges.cloudflare.com/')) {
      turnstileCalls.value++;
      const body = new URLSearchParams(String((init as RequestInit | undefined)?.body ?? ''));
      return Response.json({
        success: turnstileOk.value && body.get('response') === 'ok',
        hostname: new URL(env.PUBLIC_BASE_URL).hostname,
        action: turnstileAction.value,
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  const app = createApp({
    stores: {
      sessions: createSessionStore(env, clock),
      apiKeys: createApiKeyStore(env, clock),
      scanners: denyAllStores.scanners,
    },
    clock,
  });

  return {
    env,
    mail,
    oidc,
    clock,
    turnstileOk,
    turnstileAction,
    turnstileCalls,
    restore: () => installed.restore(),
    async call(path, init = {}) {
      const { cookies, json, bare, ...rest } = init;
      const headers = new Headers(rest.headers);
      if (cookies && cookies.size > 0) headers.set('cookie', jarHeader(cookies));
      if (json !== undefined) {
        headers.set('content-type', 'application/json');
        rest.body = JSON.stringify(json);
      }
      // A browser's same-origin hint, for cookie calls only: a key call comes from a server (KEY_IN_BROWSER).
      const keyCall = /^Bearer\s+(?:wlt|pb|pbp|pbo)_/i.test(headers.get('authorization') ?? '');
      if (
        rest.method &&
        rest.method !== 'GET' &&
        !headers.has('sec-fetch-site') &&
        !keyCall &&
        !bare
      ) {
        headers.set('sec-fetch-site', 'same-origin');
      }
      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (p: Promise<unknown>) => pending.push(p),
        passThroughOnException() {},
      };
      const res = await app.request(
        `${ORIGIN}${path}`,
        { ...rest, headers },
        env,
        ctx as unknown as ExecutionContext,
      );
      await Promise.allSettled(pending);
      if (cookies) absorb(cookies, res);
      return res;
    },
  };
}

/** Gives a user the live `platform_admin` grant that admin sign-in needs beside the group. */
export function grantPlatformAdmin(db: D1Database, userId: string) {
  return insertGrant(db, {
    id: `grant-${userId}`,
    userId,
    role: 'platform_admin',
    grantedBy: userId,
    now: TEST_NOW,
  });
}
