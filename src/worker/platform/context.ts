import { createMiddleware } from 'hono/factory';
import { safeBuildId, supportCode } from '../../shared/support-code.ts';
import { scopeAppSessions } from './app-session-scope.ts';
import type { AuthContext, AuthStores } from './auth.ts';
import { fenceOrgSessions } from './auth-org-scope.ts';
import { type Clock, systemClock } from './clock.ts';
import type { AppEnv } from './env.ts';
import { createIds, type Ids } from './ids.ts';
import { createLogger, type Logger } from './log.ts';
import { isTimedRoute, type RequestTiming, startTiming } from './request-timing.ts';
import { carriesWebBuild, WEB_BUILD_HEADER, webBuildId } from './web-build.ts';

export type Actor =
  | { type: 'user'; id: string }
  | { type: 'api_key'; id: string }
  | { type: 'system'; id: string | null }
  | { type: 'connection'; id: string }
  | { type: 'device'; id: string }
  | { type: 'scanner'; id: string };

export interface AppVariables {
  requestId: string;
  clock: Clock;
  ids: Ids;
  log: Logger;
  /** Per-request CSP nonce for SSR pages. */
  nonce: string;
  stores: AuthStores;
  auth?: AuthContext;
  /** Set on the timed scan routes only (`request-timing.ts`). */
  timing?: RequestTiming;
  /** Why the route gate refused a key; `request.done` carries it. */
  refusal?: Record<string, string | null>;
  /** The route's org sign-on declaration, stamped by `register` before its guard runs (`auth-org-scope.ts`). */
  orgSso?: 'scoped' | 'open';
  /** An org sign-on session's fence for this request: set when the session resolves, never shared between requests. */
  orgScope?: { orgId: string; check: { done: boolean } };
}

export interface AppBindings {
  Bindings: AppEnv;
  Variables: AppVariables;
}

export function actorOf(auth: AuthContext | undefined): Actor {
  if (!auth) return { type: 'system', id: null };
  if (auth.kind === 'session') return { type: 'user', id: auth.userId };
  if (auth.kind === 'scanner') return { type: 'scanner', id: auth.scannerId };
  return { type: 'api_key', id: auth.keyId };
}

export interface ContextOptions {
  clock?: Clock;
  /** A factory is called per request with that request's env, so nothing outlives the request. */
  stores: AuthStores | ((env: AppEnv) => AuthStores);
  logger?: (base: Record<string, unknown>) => Logger;
}

/** Share of successful requests that log `request.done`; every 4xx logs. */
const SUCCESS_SAMPLE = 0.05;

/** Keeps a background read alive past the response; without an execution context (unit tests) it simply runs. */
function holdOpen(
  c: { executionCtx: { waitUntil(read: Promise<unknown>): void } },
  read: Promise<unknown>,
): void {
  try {
    c.executionCtx.waitUntil(read);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('no ExecutionContext')) throw error;
  }
}

/** Sets requestId, clock, ids, logger, nonce and auth stores on every request. */
export function requestContext(options: ContextOptions) {
  return createMiddleware<AppBindings>(async (c, next) => {
    const clock = options.clock ?? systemClock;
    const ids = createIds(clock);
    const requestId = c.req.header('cf-ray') ?? ids.id();
    c.set('requestId', requestId);
    c.set('clock', clock);
    c.set('ids', ids);
    c.set('nonce', btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))));
    const timing = isTimedRoute(c.req.method, c.req.path) ? startTiming(clock) : undefined;
    if (timing) {
      c.env = timing.wrapEnv(c.env);
      c.set('timing', timing);
    }
    const stores = typeof options.stores === 'function' ? options.stores(c.env) : options.stores;
    c.set('stores', fenceOrgSessions(c, scopeAppSessions(c, stores)));
    const build = safeBuildId(c.env.CF_VERSION?.id);
    const base = { requestId, supportCode: supportCode(requestId), build };
    c.set('log', options.logger ? options.logger(base) : createLogger(base));
    c.header('x-request-id', requestId);
    const started = clock.now();
    await next();
    // An upgrade response (101 with a socket) is returned untouched.
    if (build && c.res.status !== 101 && !(c.res as { webSocket?: unknown }).webSocket) {
      // Copied: a static-asset response has immutable headers.
      c.res = new Response(c.res.body, c.res);
      c.res.headers.set('x-passbook-build', build);
    }
    if (carriesWebBuild(c.req.method, c.req.path, c.res)) {
      const web = webBuildId(
        c.env,
        new URL(c.req.url).origin,
        c.var.log,
        (read) => holdOpen(c, read),
        clock.now(),
      );
      if (web) {
        c.res = new Response(c.res.body, c.res);
        c.res.headers.set(WEB_BUILD_HEADER, web);
      }
    }
    if (timing) {
      const { header, ...numbers } = timing.finish();
      if (header) c.res.headers.set('server-timing', header);
      c.var.log.info('scan.timing', {
        route: c.req.routePath,
        ...numbers,
      });
    }
    const status = c.res.status;
    // Route pattern only, never the URL: paths carry capability tokens. 5xx is logged by the error handler.
    if (status < 500 && (status >= 400 || Math.random() < SUCCESS_SAMPLE))
      c.var.log.info('request.done', {
        route: c.req.routePath,
        method: c.req.method,
        status,
        ms: clock.now() - started,
        ...((c.var.auth?.kind === 'api_key' || c.var.auth?.kind === 'session') && c.var.auth.via
          ? { via: c.var.auth.via }
          : {}),
        ...c.var.refusal,
      });
  });
}
