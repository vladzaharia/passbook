import type { MockOidcUser } from '../../../../test/mock-oidc/index.ts';
import { all, run } from '../../platform/db.ts';
import { sha256Base64Url } from '../../platform/ids.ts';
import { absorb, ISSUER, type Jar, type TestHarness } from './test-support.ts';

const IOS_UA = 'Mozilla/5.0 PassBookStaff/1.0 (ios)';
export const ANDROID_UA = 'Mozilla/5.0 PassBookStaff/1.0 (android)';

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

export interface Pkce {
  verifier: string;
  challenge: string;
  /** The `__Host-wallet_native` cookie value B. */
  binding: string;
  bind: string;
  state: string;
}

export async function newPkce(): Promise<Pkce> {
  const verifier = random();
  const binding = random();
  return {
    verifier,
    challenge: await sha256Base64Url(verifier),
    binding,
    bind: await sha256Base64Url(binding),
    state: random(24),
  };
}

export const startQuery = (p: Pkce, extra: Record<string, string> = {}, platform = 'ios') =>
  new URLSearchParams({
    challenge: p.challenge,
    state: p.state,
    platform,
    bind: p.bind,
    ...extra,
  }).toString();

/** The native flow rows, newest last. */
export const nativeRows = (h: TestHarness) =>
  all<{
    id: string;
    state: string;
    next: string | null;
    code_hash: string | null;
    platform: string;
  }>(
    h.env.DB,
    'SELECT id, state, next, code_hash, platform FROM auth_native_flows ORDER BY created_at, rowid',
  );

export const sessionRows = (h: TestHarness) =>
  all<{
    id_hash: string;
    client: string;
    amr: string;
    idle_expires_at: number;
    expires_at: number;
  }>(
    h.env.DB,
    'SELECT id_hash, client, amr, idle_expires_at, expires_at FROM sessions ORDER BY created_at, rowid',
  );

/** Provider authorize step: returns the callback path and the redirect that led there. */
export async function authorize(h: TestHarness, to: string, user: Pick<MockOidcUser, 'sub'>) {
  const loc = new URL(to);
  loc.searchParams.set('login_hint', user.sub);
  const authz = await h.oidc.handle(new Request(loc.toString().replace(ISSUER, 'http://mock')));
  const cb = new URL(authz.headers.get('location') ?? '');
  return `${cb.pathname}${cb.search}`;
}

export interface NativeRun {
  pkce: Pkce;
  /** The system browser's cookie jar. */
  jar: Jar;
  start: Response;
  callbackPath: string | null;
  /** The callback's response; null when start refused. */
  cb: Response | null;
  code: string | null;
  returnState: string | null;
}

export const codeFrom = (res: Response | null) => {
  const loc = res?.headers.get('location');
  if (!loc) return { code: null, state: null, url: null };
  const url = new URL(loc);
  return { code: url.searchParams.get('code'), state: url.searchParams.get('state'), url };
};

/** start -> provider -> callback, as the system browser would, for `user`. */
export async function nativeSignIn(
  h: TestHarness,
  user: MockOidcUser,
  opts: { query?: Record<string, string>; platform?: string; pkce?: Pkce } = {},
): Promise<NativeRun> {
  h.oidc.addUser(user);
  const pkce = opts.pkce ?? (await newPkce());
  const jar: Jar = new Map();
  const start = await h.call(
    `/auth/native/start?${startQuery(pkce, opts.query, opts.platform ?? 'ios')}`,
    { cookies: jar },
  );
  const to = start.headers.get('location');
  if (start.status !== 302 || !to?.startsWith(ISSUER))
    return { pkce, jar, start, callbackPath: null, cb: null, code: null, returnState: null };
  const callbackPath = await authorize(h, to, user);
  const cb = await h.call(callbackPath, { cookies: jar });
  const { code, state } = codeFrom(cb);
  return { pkce, jar, start, callbackPath, cb, code, returnState: state };
}

export interface ExchangeInput {
  code: string;
  verifier: string;
  /** Undefined sends no binding cookie. */
  binding?: string;
  ua?: string | null;
  /** `absent` sends no header at all. */
  site?: string | 'absent';
  origin?: string;
  extraCookies?: Record<string, string>;
}

/** The WebView's POST. Defaults to a request that passes every guard. */
export async function exchange(h: TestHarness, a: ExchangeInput) {
  const headers = new Headers({ 'content-type': 'application/x-www-form-urlencoded' });
  if (a.ua !== null) headers.set('user-agent', a.ua ?? IOS_UA);
  if (a.site !== 'absent') headers.set('sec-fetch-site', a.site ?? 'none');
  if (a.origin) headers.set('origin', a.origin);
  const jar: Jar = new Map(Object.entries(a.extraCookies ?? {}));
  if (a.binding !== undefined) jar.set('__Host-wallet_native', a.binding);
  const res = await h.call('/auth/native/exchange', {
    method: 'POST',
    headers,
    cookies: jar,
    body: new URLSearchParams({ code: a.code, verifier: a.verifier }).toString(),
    bare: true,
  });
  return { res, jar };
}

/** Exchange with everything right for a finished run. */
export const exchangeRun = (h: TestHarness, run: NativeRun, over: Partial<ExchangeInput> = {}) =>
  exchange(h, {
    code: run.code ?? '',
    verifier: run.pkce.verifier,
    binding: run.pkce.binding,
    ...over,
  });

/** Cookies set (not cleared) by a response. */
export function setCookies(res: Response): string[] {
  const jar: Jar = new Map();
  absorb(jar, res);
  return [...jar.keys()];
}

/** The worker project shares one database per file: each test starts from no flows, sessions or proof links. */
export async function resetFlows(h: TestHarness): Promise<void> {
  for (const table of ['sessions', 'oidc_flows', 'auth_native_flows', 'magic_links'])
    await run(h.env.DB, `DELETE FROM ${table}`);
}
