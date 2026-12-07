import type { Context } from 'hono';
import type { OrgCapability } from '../../shared/contracts/org-membership.ts';
import { capabilityState } from './auth-capability.ts';
import { assertScopeOrg, orgSsoScope } from './auth-org-scope.ts';
import type { ApiKeyAuth, AuthContext, SessionAuth, WorkbenchPin } from './auth-types.ts';
import { type KeyCaller, TRY_TOKEN_PREFIX } from './browser-signals.ts';
import type { AppBindings } from './context.ts';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from './errors.ts';
import { workbenchTestOnly } from './errors-denial.ts';
import { enforceFeatures, type FeatureRule, trackFeatures } from './feature-guard.ts';
import { ownPersonalOrgId } from './repo-own-personal.ts';
import { ownSandboxOrgId } from './repo-own-sandbox.ts';
import { isRead, type StepUp } from './route-auth-spec.ts';
import { serviceContext } from './service-context.ts';
import { assertConsoleGroup, assertStepUp, hasConsoleAccess } from './sign-in-guard.ts';

/** The org a Workbench token pins this principal to, or undefined for every other credential. */
export function workbenchPinOf(auth: AuthContext | undefined): WorkbenchPin | undefined {
  return auth?.kind === 'session' || auth?.kind === 'api_key' ? auth.workbench : undefined;
}

/** True for a request made with a `pbtry_` token of either subject (the sandbox alias included). */
export const viaToken = (auth: AuthContext | undefined): boolean =>
  (auth?.kind === 'session' || auth?.kind === 'api_key') && auth.via === 'try';

/**
 * A pinned principal acting on another org: 404, so the token learns nothing about it. Every org a
 * member token names (query, body, path) and every tenant authority it asks for passes here.
 */
export function assertWorkbenchOrg(auth: AuthContext | undefined, orgId: string | null): void {
  assertScopeOrg(auth, orgId);
  const pin = workbenchPinOf(auth);
  if (pin && orgId !== pin.orgId) throw new NotFoundError();
  const own = auth?.kind === 'session' ? auth.ownPersonalOrg : undefined;
  if (own && orgId !== own)
    throw new ForbiddenError(
      "You don't have console access. Ask an administrator.",
      'CONSOLE_ACCESS_REQUIRED',
    );
}

/**
 * The session user's own personal org when the request names it (a path id, or `orgId` in the query) and
 * the session may open it without the console group (`personal` role, Polaris ID); else null. A request
 * that names another org, or none, gets null. One lookup, only for such a session.
 */
export async function ownPersonalOrgFor(
  c: Context<AppBindings>,
  session: SessionAuth,
  named: readonly (string | undefined)[],
): Promise<string | null> {
  if (session.scopeOrg || session.amr !== 'oidc' || !session.roles.includes('personal'))
    return null;
  const own = await ownPersonalOrgId(c.env.DB, session.userId);
  return own !== null && named.includes(own) ? own : null;
}

/** The console access of a cookie session; on a tenant route it also asserts the console group. */
export async function consoleOf(
  c: Context<AppBindings>,
  session: SessionAuth,
  ownOnlyAdmitted: boolean,
  sessionKind: string,
): Promise<{ consoleAccess: boolean; ownPersonalOrg?: string }> {
  // `routeOrg` is for the own-personal and console-group checks only (never null for a scoped session: see above).
  const routeOrg = c.req.param('orgId') ?? c.req.param('id') ?? c.req.query('orgId');
  // An org sign-on session names its own org or none: another org in `:orgId` or `?orgId` is not found. A bare
  // `:id` is not read as an org here (most are not); a route whose `:id` is the org is fenced by its handler.
  const named = c.req.param('orgId') ?? c.req.query('orgId');
  if (session.scopeOrg && named !== undefined) assertScopeOrg(session, named, false);
  const ownPersonal = await ownPersonalOrgFor(c, session, [routeOrg]);
  const open = !ownOnlyAdmitted || ownPersonal !== null || hasConsoleAccess(c, session);
  if (sessionKind === 'tenant' && open)
    assertConsoleGroup(c, session, { orgId: routeOrg ?? '', ownSandbox: null, ownPersonal });
  // The console-group exemption was used for this org alone: any other org the handler acts on is refused
  // in `assertWorkbenchOrg` (a body can name an org the query did not).
  const pinned = ownPersonal !== null && !hasConsoleAccess(c, session);
  return { consoleAccess: open, ...(pinned ? { ownPersonalOrg: ownPersonal } : {}) };
}

interface Decl {
  sessionKind: 'plain' | 'tenant' | 'admin';
  capability?: OrgCapability;
  feature?: FeatureRule;
  stepUp?: StepUp;
  ownOnlyAdmitted: boolean;
  /** A sandbox's person, in their own sandbox: the console-group exemption, re-checked here (developer, own open sandbox). */
  ownSandbox?: boolean;
}

/**
 * The session checks of `requireCaller` for a member token (a Test-mode session pinned to one org), which
 * came as a bearer: no cookie and so no CSRF. The org console group still applies, and a step-up asks what
 * the session would. A token is never a platform admin.
 */
export async function admitTokenSession(
  c: Context<AppBindings>,
  session: SessionAuth,
  decl: Decl,
): Promise<void> {
  if (decl.sessionKind === 'admin') throw workbenchTestOnly();
  // A member token is a Test-mode pin to one org; it never carries an org sign-on fence.
  if (session.scopeOrg) throw orgSsoScope();
  // As `sessionOrThrow` does: a step-up's `when` may read the principal.
  c.set('auth', session);
  const ownPersonal = await ownPersonalOrgFor(c, session, [session.workbench?.orgId]);
  const consoleAccess = decl.ownSandbox
    ? undefined
    : !decl.ownOnlyAdmitted || ownPersonal !== null || hasConsoleAccess(c, session);
  if (decl.ownSandbox && session.workbench) {
    assertConsoleGroup(c, session, {
      orgId: session.workbench.orgId,
      ownSandbox: await ownSandboxOrgId(c.env.DB, session.userId),
    });
  } else if (decl.ownSandbox) throw workbenchTestOnly();
  else if (decl.sessionKind === 'tenant' && consoleAccess)
    assertConsoleGroup(c, session, {
      orgId: session.workbench?.orgId ?? '',
      ownSandbox: null,
      ownPersonal,
    });
  if (decl.stepUp && (!decl.stepUp.when || (await decl.stepUp.when(c))))
    assertStepUp(c, session, decl.stepUp.maxAgeSec);
  const principal: SessionAuth = { ...session, mode: 'test', consoleAccess };
  if (decl.capability)
    capabilityState.set(principal, { capability: decl.capability, proven: false });
  // The org's `api` plan level applies to a member token as to a key: it is a bearer, used from code.
  trackFeatures(principal, decl.feature, { key: 'api', atLeast: isRead(c) ? 'read' : 'full' });
  c.set('auth', principal);
  if (session.workbench)
    await enforceFeatures(serviceContext(c), principal, session.workbench.orgId);
}

/** A bearer on an `auth` route: a `pbtry_` token through the Workbench store when wired, any other key through `apiKeys`. */
export function resolveBearer(
  c: Context<AppBindings>,
  token: string,
  caller: KeyCaller,
  limited: { limited: 'ok' } | undefined,
): Promise<ApiKeyAuth | SessionAuth | null> {
  const workbench = c.var.stores.workbench;
  return workbench && token.startsWith(TRY_TOKEN_PREFIX)
    ? workbench.resolve(token, caller, limited)
    : c.var.stores.apiKeys.resolve(token, caller, limited);
}

/** Org-scoped API keys may only touch their own org; platform keys and admins may touch any. */
export function assertOrgAccess(auth: AuthContext | undefined, orgId: string): void {
  if (!auth) throw new UnauthenticatedError();
  assertWorkbenchOrg(auth, orgId);
  if (auth.kind === 'api_key' && auth.orgId !== null && auth.orgId !== orgId) {
    throw new ForbiddenError('The API key cannot access this organization.', 'ORG_FORBIDDEN');
  }
  if (auth.kind === 'scanner' && auth.orgId !== orgId) {
    throw new ForbiddenError('The scanner cannot access this organization.', 'ORG_FORBIDDEN');
  }
}
