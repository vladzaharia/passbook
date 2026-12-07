import type { Context, MiddlewareHandler } from 'hono';
import { safeNextPath } from '../../shared/next.ts';
import {
  canUseConsole,
  isRecentSignIn,
  isStrongAmr,
  type SignInLevel,
  STEP_UP_SECONDS,
} from '../../shared/sign-in.ts';
import { hasConsoleGroup, hasDeveloperAccess } from '../../shared/spaces.ts';
import type { ApiKeyAuth, SessionAuth } from './auth.ts';
import type { AppBindings } from './context.ts';
import { noteKeyRefused, reportDenied } from './denied.ts';
import {
  cliTokenNotAllowed,
  ForbiddenError,
  IdpSignInRequiredError,
  MoneyScopeRequiredError,
  StepUpRequiredError,
} from './errors.ts';
import { isMoneyCall, type RouteAuth, stepUpOfAuth } from './route-auth-spec.ts';
import { innerOf } from './router-scope.ts';
import { serviceContext } from './service-context.ts';

export { STEP_UP_SECONDS };

// A session guard registers the level it enforces, so the route inventory test and the OpenAPI
// document (`x-sign-in`) read it from one place. Deny by default: an undeclared session guard is `idp`.
const levels = new WeakMap<object, SignInLevel>();

/** Declares the sign-in level a guard enforces. */
export function declareSignIn<T extends object>(guard: T, level: SignInLevel): T {
  levels.set(guard, level);
  return guard;
}

const oidcOnly = new WeakSet<object>();

/** Marks a guard that admits Polaris ID sessions only (no break-glass, no email link), for `x-sign-in: oidc`. */
export function declareOidcOnly<T extends object>(guard: T): T {
  oidcOnly.add(guard);
  return guard;
}
export const isOidcOnly = (guard: object): boolean => oidcOnly.has(innerOf(guard));

/** How a `platform` route treats a key: `key` (any request), `conditional` (`key.unless`), `person` (never). */
export type PlatformKeyMode = 'key' | 'conditional' | 'person';
const platformKeys = new WeakMap<object, { mode: PlatformKeyMode; scope: string }>();

/** Declares a `platform` route's key access and scope, so the route inventory and the OpenAPI document read one answer. */
export function declarePlatformKey<T extends object>(
  guard: T,
  mode: PlatformKeyMode,
  scope: string,
): T {
  platformKeys.set(guard, { mode, scope });
  return guard;
}
export const platformKeyOf = (
  guard: object,
): { mode: PlatformKeyMode; scope: string } | undefined => platformKeys.get(innerOf(guard));

const platformKeysOwn = new WeakSet<object>();

/** Marks a `scope` guard a Platform key may pass for reads (`platformKeys: 'own'`), so the route inventory lists it. */
export function declarePlatformKeysOwn<T extends object>(guard: T): T {
  platformKeysOwn.add(guard);
  return guard;
}
export const isPlatformKeysOwn = (guard: object): boolean => platformKeysOwn.has(innerOf(guard));

/** The level a guard enforces, or undefined when it is no session guard. */
export const signInLevelOf = (guard: object): SignInLevel | undefined => levels.get(innerOf(guard));

/** Where a refused caller signs in with Polaris ID: back to the surface they were using. */
function surfaceFor(c: Context<AppBindings>): string {
  const path = c.req.path;
  return path.startsWith('/api/v1/developer')
    ? '/developers'
    : path.startsWith('/api/v1/orgs/invitations') || path.startsWith('/api/v1/invitations')
      ? '/invite'
      : path.startsWith('/api/v1/scan')
        ? '/scan'
        : '/admin';
}

export function signInUrlFor(c: Context<AppBindings>): string {
  return `/auth/oidc/start?next=${surfaceFor(c)}`;
}

/**
 * The one place an email-link session is refused. `any` admits every session; `idp` needs a strong
 * one, or an email one inside its grace window (`consoleUntil`); `strict` needs a strong one, always.
 */
export function assertSignIn(
  c: Context<AppBindings>,
  session: SessionAuth,
  level: SignInLevel,
): void {
  if (level === 'any') return;
  if (
    level === 'strict'
      ? isStrongAmr(session.amr)
      : canUseConsole(session, serviceContext(c).clock.now())
  )
    return;
  reportDenied(c, 'IDP_SIGN_IN_REQUIRED', session);
  throw new IdpSignInRequiredError(signInUrlFor(c));
}

/** `strict` for a handler or router that already holds the session. */
export const assertStrictSignIn = (c: Context<AppBindings>, session: SessionAuth): void =>
  assertSignIn(c, session, 'strict');

/** The page the person is on (a same-origin Referer), else the surface the route belongs to. */
function stepUpNext(c: Context<AppBindings>): string {
  const referer = c.req.header('referer');
  if (referer && URL.canParse(referer)) {
    const url = new URL(referer);
    if (url.origin === new URL(c.req.url).origin) {
      const page = safeNextPath(`${url.pathname}${url.search}`);
      if (page) return page;
    }
  }
  return surfaceFor(c);
}

/**
 * The one place a step-up sign-in URL is built: same-origin `/auth/...` only, Polaris ID asked again
 * (`prompt=login&max_age=0`), a break-glass session entering its token again. `next` passes `safeNextPath`.
 */
export function stepUpStartFor(session: Pick<SessionAuth, 'amr'>, next?: string): string {
  const safe = next === undefined ? null : safeNextPath(next);
  const query = safe ? `next=${encodeURIComponent(safe)}` : '';
  if (session.amr === 'breakglass') return `/auth/breakglass${query ? `?${query}` : ''}`;
  return `/auth/oidc/start?prompt=login&max_age=0${query ? `&${query}` : ''}`;
}

/** The refusal that tells the client to sign in again: the one place a `StepUpRequiredError` is built. */
export function stepUpRequired(
  session: Pick<SessionAuth, 'amr'>,
  next?: string,
): StepUpRequiredError {
  return new StepUpRequiredError(stepUpStartFor(session, next));
}

/**
 * A sensitive action needs a recent sign-in: the session's `auth_time` within `maxAgeSec`. A session
 * with no `auth_time` (an email link, or a provider that sent none) is always stale. A try token is its
 * session in a key's clothing, so it carries the session's `auth_time`; other keys never get here.
 */
export function assertStepUp(
  c: Context<AppBindings>,
  session: Pick<SessionAuth, 'authTime' | 'amr'>,
  maxAgeSec: number,
): void {
  const now = serviceContext(c).clock.now();
  if (isRecentSignIn(session.authTime, now, maxAgeSec)) return;
  throw stepUpRequired(session, stepUpNext(c));
}

const moneyGuards = new WeakMap<object, { conditional: boolean }>();

/** Declares that a guard enforces a money flag, so `x-money` and the money-route inventory read one answer. */
export function declareMoney<T extends object>(guard: T, decl: { conditional: boolean }): T {
  moneyGuards.set(guard, decl);
  return guard;
}
/** The scope a key needs on a tenant `money` route. In no role preset: named on a key at mint. */
const MONEY_TENANT_SCOPE = 'billing:write';

/** Refuses a personal key, or a tenant key without `billing:write`, on a money call (audited as MISSING_SCOPE). */
export async function assertTenantMoney(
  c: Context<AppBindings>,
  auth: RouteAuth,
  key: ApiKeyAuth,
): Promise<void> {
  const money = 'money' in auth ? auth.money : undefined;
  if (!(await isMoneyCall(c, money))) return;
  if (key.keyKind !== 'personal' && key.scopes.includes(MONEY_TENANT_SCOPE)) return;
  reportDenied(c, 'MISSING_SCOPE', key);
  noteKeyRefused(c, { code: 'MISSING_SCOPE', keyId: key.keyId, scope: MONEY_TENANT_SCOPE });
  throw new MoneyScopeRequiredError(MONEY_TENANT_SCOPE);
}

/** Declares the step-up, money flag and Platform key mode a guard enforces. */
export function declareStepUpAndMoney(guard: object, auth: RouteAuth): void {
  const stepUp = stepUpOfAuth(auth);
  if (stepUp)
    declareStepUp(guard, { maxAgeSec: stepUp.maxAgeSec, conditional: stepUp.when !== undefined });
  const money = 'money' in auth ? auth.money : undefined;
  if (money) declareMoney(guard, { conditional: money !== true });
  if ('platform' in auth)
    declarePlatformKey(
      guard,
      !auth.key ? 'person' : auth.key === true ? 'key' : 'conditional',
      auth.platform,
    );
}
export const moneyOf = (guard: object): { conditional: boolean } | undefined =>
  moneyGuards.get(innerOf(guard));

/** A route's step-up, as the OpenAPI document and the route inventory read it. */
export interface StepUpDecl {
  maxAgeSec: number;
  /** Asked only for some requests (a body that touches a secret, a sensitive role). */
  conditional: boolean;
}
const stepUps = new WeakMap<object, StepUpDecl>();

/** Declares the step-up a guard enforces, so no sensitive route is invisible to the inventory. */
export function declareStepUp<T extends object>(guard: T, decl: StepUpDecl): T {
  stepUps.set(guard, decl);
  return guard;
}

/** The step-up a guard enforces, or undefined. */
export const stepUpOf = (guard: object): StepUpDecl | undefined => stepUps.get(innerOf(guard));

/**
 * Step-up for a session, registered per route (`router.post(path, requireStepUp(...))`) ahead of its
 * handler; a key passes untouched, except a developer try token, which asks what its session would. With `when`, only requests it accepts are asked (it may read the body).
 */
export const requireStepUp = (
  maxAgeSec: number,
  when?: (c: Context<AppBindings>) => boolean | Promise<boolean>,
): MiddlewareHandler<AppBindings> =>
  declareStepUp(
    async (c, next) => {
      const auth = c.var.auth;
      // A CLI token never meets a step-up: the Workbench does that work (`CLI_TOKEN_NOT_ALLOWED`).
      if (auth?.kind === 'api_key' && auth.via === 'cli') throw cliTokenNotAllowed();
      const person =
        auth?.kind === 'session'
          ? auth
          : auth?.kind === 'api_key' && auth.via === 'try'
            ? { authTime: auth.sessionAuthTime ?? null, amr: auth.sessionAmr ?? ('oidc' as const) }
            : null;
      if (person && (!when || (await when(c)))) assertStepUp(c, person, maxAgeSec);
      await next();
    },
    { maxAgeSec, conditional: when !== undefined },
  );

/** The JSON body of a request, or undefined when it has none or is malformed (validation reports that). */
export async function peekBody(c: Context<AppBindings>): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await c.req.json();
    return body !== null && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * The one exemption from the console group (Workbench v2, Phase 3): a developer acting on their own open
 * sandbox. `ownSandbox` is the id of the session user's open sandbox org, looked up by the caller (null: none).
 */
export const ownSandboxExempt = (
  session: SessionAuth,
  orgId: string,
  ownSandbox: string | null,
): boolean => ownSandbox !== null && ownSandbox === orgId && hasDeveloperAccess(session.roles);

/**
 * The console-group exemption of a `personal` holder, as a platform admin has it through `console`: only
 * their own personal org. `ownPersonal` is the id of the session user's personal org, looked up by the caller.
 */
export const ownPersonalExempt = (
  session: SessionAuth,
  orgId: string,
  ownPersonal: string | null,
): boolean =>
  ownPersonal !== null &&
  ownPersonal === orgId &&
  session.amr === 'oidc' &&
  session.roles.includes('personal');

/**
 * With `OIDC_CONSOLE_GROUP_REQUIRED` on, an org console needs the admin group (`console`) or platform
 * admin. Polaris ID sessions only: an email-link session keeps the console grace rules, and break-glass
 * carries the admin role. `sandbox` names the org and the caller's own sandbox when the exemption applies.
 */
export function assertConsoleGroup(
  c: Context<AppBindings>,
  session: SessionAuth,
  sandbox?: { orgId: string; ownSandbox: string | null; ownPersonal?: string | null },
): void {
  if (consoleGroupOk(c, session)) return;
  if (sandbox && ownSandboxExempt(session, sandbox.orgId, sandbox.ownSandbox)) return;
  if (sandbox && ownPersonalExempt(session, sandbox.orgId, sandbox.ownPersonal ?? null)) return;
  reportDenied(c, 'FORBIDDEN', session);
  throw new ForbiddenError(
    "You don't have console access. Ask an administrator.",
    'CONSOLE_ACCESS_REQUIRED',
  );
}

/** The console group rule: not required, not a Polaris ID session, or the group is held. */
const consoleGroupOk = (c: Context<AppBindings>, session: SessionAuth): boolean =>
  // Org sign-on: access is the membership in `scopeOrg`, which every org check proves; no group is held. Only
  // where a route declared org sign-on (layer 1 passed): anywhere else the group rule stands.
  (!!session.scopeOrg && !!c.var.orgSso) ||
  c.env.OIDC_CONSOLE_GROUP_REQUIRED !== 'true' ||
  session.amr !== 'oidc' ||
  hasConsoleGroup(session.roles);

/** Whether the session passes the console checks (`idp` level and the console group), without refusing. */
export function hasConsoleAccess(c: Context<AppBindings>, session: SessionAuth): boolean {
  return canUseConsole(session, serviceContext(c).clock.now()) && consoleGroupOk(c, session);
}

/** `RouteAuth.developer`: the developer role, or a platform admin. */
export function assertDeveloper(c: Context<AppBindings>, session: SessionAuth): void {
  if (hasDeveloperAccess(session.roles)) return;
  reportDenied(c, 'FORBIDDEN', session);
  throw new ForbiddenError(
    "You don't have developer access. Ask an administrator.",
    'DEVELOPER_ACCESS_REQUIRED',
  );
}
