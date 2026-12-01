/** One recorded request to the mock provider. `form` is empty for a GET. */
export interface OAuthCall {
  kind: 'authorize' | 'token' | 'revoke' | 'other';
  url: string;
  form: URLSearchParams;
}

export interface MockOAuth {
  /** Pass as `setDeps({ fetchImpl })`. */
  fetchImpl: typeof fetch;
  calls: OAuthCall[];
  /** Calls of one kind, optionally narrowed to a grant type. */
  count(kind: OAuthCall['kind'], grant?: string): number;
  /** Overrides the next answers entirely (return a Response); falls back to the issuer when it returns undefined. */
  reply?: (call: OAuthCall) => Response | Promise<Response | undefined> | undefined;
  /** Answer every token call with this status and OAuth error (e.g. 400 invalid_grant) until cleared. */
  failToken: { status: number; error: string } | null;
  /** Answer every revoke call with this status until cleared. */
  failRevoke: number | null;
  /** Holds token answers until released (for concurrency tests). */
  hold(): () => void;
  /** Tokens handed out so far: `AT-n` and `RT-n`. */
  issued: number;
  /** Seconds a new access token lives. */
  expiresIn: number;
}

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake OAuth vendor: authorize, token (code and refresh, rotating) and revoke, with counted calls and settable failures. */
export function mockOAuth(): MockOAuth {
  let gate: Promise<void> = Promise.resolve();
  const m: MockOAuth = {
    calls: [],
    failToken: null,
    failRevoke: null,
    issued: 0,
    expiresIn: 3600,
    count: (kind, grant) =>
      m.calls.filter((c) => c.kind === kind && (!grant || c.form.get('grant_type') === grant))
        .length,
    hold() {
      let release!: () => void;
      gate = new Promise<void>((r) => (release = r));
      return () => release();
    },
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const path = new URL(target).pathname;
      const kind: OAuthCall['kind'] = path.endsWith('/authorize')
        ? 'authorize'
        : path.endsWith('/token')
          ? 'token'
          : path.endsWith('/revoke')
            ? 'revoke'
            : 'other';
      const call: OAuthCall = {
        kind,
        url: target,
        form: new URLSearchParams(init?.body ? String(init.body) : ''),
      };
      m.calls.push(call);
      const custom = await m.reply?.(call);
      if (custom) return custom;
      if (kind === 'revoke') return m.failRevoke ? json({}, m.failRevoke) : json({});
      if (kind !== 'token') return json({}, 404);
      await gate;
      if (m.failToken) return json({ error: m.failToken.error }, m.failToken.status);
      m.issued += 1;
      return json({
        access_token: `AT-${m.issued}`,
        refresh_token: `RT-${m.issued}`,
        expires_in: m.expiresIn,
      });
    }) as unknown as typeof fetch,
  };
  return m;
}
