import type { Amr, Role, SessionAuth, SessionClient, SessionStore } from '../../platform/auth.ts';
import { type Clock, systemClock } from '../../platform/clock.ts';
import type { AppEnv } from '../../platform/env.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { parseRoles } from '../../platform/json-column.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { ringCancelledJobs } from '../scan/device-job-cancel.ts';
import { endCliTokensOf } from '../workbench/cli-revoke.ts';
import { breakglassSessionLive } from './breakglass-live.ts';
import * as repo from './repo-sessions.ts';
import { auditSessionRefusal } from './session-refusal.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface SessionLifetime {
  idleMs: number;
  absoluteMs: number;
  /** Minimum gap between `last_seen_at` writes. */
  touchEveryMs: number;
}

export type { SessionClient };

const APP_IDLE_MS = 30 * MINUTE;
const APP_ABSOLUTE_MS = 12 * HOUR;

function roleLifetime(roles: readonly Role[], amr?: Amr): SessionLifetime {
  // An org sign-on session carries only `user`: its short life is set by the amr, not by a role.
  if (amr === 'org_sso') return { idleMs: HOUR, absoluteMs: 12 * HOUR, touchEveryMs: MINUTE };
  if (amr === 'breakglass')
    return { idleMs: 30 * MINUTE, absoluteMs: 4 * HOUR, touchEveryMs: MINUTE };
  if (roles.includes('admin')) return { idleMs: HOUR, absoluteMs: 12 * HOUR, touchEveryMs: MINUTE };
  // A Polaris ID session carries console and developer power on a role snapshot, so it ends sooner than an email session.
  return amr === 'oidc'
    ? { idleMs: 8 * HOUR, absoluteMs: 7 * DAY, touchEveryMs: 5 * MINUTE }
    : { idleMs: 30 * DAY, absoluteMs: 90 * DAY, touchEveryMs: 5 * MINUTE };
}

/** The role's limits; an app session takes the shorter of those and the app's (each time, so a touch cannot lengthen it). */
export function lifetimeFor(
  roles: readonly Role[],
  amr?: Amr,
  client: SessionClient = 'web',
): SessionLifetime {
  const life = roleLifetime(roles, amr);
  if (client !== 'app') return life;
  return {
    ...life,
    idleMs: Math.min(life.idleMs, APP_IDLE_MS),
    absoluteMs: Math.min(life.absoluteMs, APP_ABSOLUTE_MS),
  };
}

const AUTH_TIME_SKEW_MS = 5 * MINUTE;
const AUTH_TIME_WARN_MS = MINUTE;

/**
 * Break-glass proves itself now; Polaris ID's claim is kept only when positive and within the skew of
 * now, and never later than now, so a provider clock running ahead cannot stretch the step-up window.
 */
function authTimeFor(amr: Amr, claimed: number | undefined, now: number): number | null {
  if (amr === 'breakglass') return now;
  if ((amr !== 'oidc' && amr !== 'org_sso') || claimed === undefined) return null;
  if (!Number.isFinite(claimed) || claimed <= 0 || claimed > now + AUTH_TIME_SKEW_MS) return null;
  return Math.min(claimed, now);
}

export const hashSessionCookie = (cookieValue: string) => sha256Hex(cookieValue);

export interface NewSession {
  cookieValue: string;
  idHash: string;
  csrfSecret: string;
  maxAgeSeconds: number;
}

/** Always a fresh id: callers revoke any presented session first (fixation). */
export async function createSession(
  ctx: ServiceContext,
  input: {
    userId: string;
    roles: Role[];
    /** Never `org_sso`: only the org sign-on callback makes that row. */
    amr: Exclude<Amr, 'org_sso'>;
    ipPrefix: string | null;
    userAgent: string | null;
    client?: SessionClient;
    /** When the identity provider last authenticated the person (ms). Kept as NULL when absent or implausible. */
    authTime?: number;
  },
): Promise<NewSession> {
  const now = ctx.clock.now();
  const client = input.client ?? 'web';
  const life = lifetimeFor(input.roles, input.amr, client);
  const authTime = authTimeFor(input.amr, input.authTime, now);
  if (input.authTime !== undefined && Math.abs(input.authTime - now) > AUTH_TIME_WARN_MS)
    ctx.log.warn('auth.auth_time_skew', {
      code: 'AUTH_TIME_SKEW',
      skewMs: Math.round(input.authTime - now),
    });
  const cookieValue = ctx.ids.token(32);
  const idHash = await hashSessionCookie(cookieValue);
  const csrfSecret = ctx.ids.token(32);
  await repo.insertSession(ctx.env.DB, {
    idHash,
    userId: input.userId,
    amr: input.amr,
    authTime,
    roles: input.roles,
    csrfSecret,
    now,
    idleExpiresAt: now + life.idleMs,
    expiresAt: now + life.absoluteMs,
    ipPrefix: input.ipPrefix,
    userAgent: input.userAgent?.slice(0, 256) ?? null,
    client,
  });
  return { cookieValue, idHash, csrfSecret, maxAgeSeconds: Math.floor(life.absoluteMs / 1000) };
}

export interface ResolvedSession extends SessionAuth {
  expiresAt: number;
}

export async function resolveSession(
  env: AppEnv,
  clock: Clock,
  cookieValue: string,
): Promise<ResolvedSession | null> {
  if (!cookieValue || cookieValue.length > 256) return null;
  const idHash = await hashSessionCookie(cookieValue);
  const resolved = await resolveSessionByHash(env, clock, idHash, true);
  if (!resolved) await auditSessionRefusal(env, clock, idHash);
  return resolved;
}

/** The same check from the stored id hash. A job that serves the person's own earlier request does not touch it. */
export async function resolveSessionByHash(
  env: Pick<AppEnv, 'DB'>,
  clock: Clock,
  idHash: string,
  touch = false,
): Promise<ResolvedSession | null> {
  const row = await repo.getSession(env.DB, idHash);
  if (!row || row.revoked_at !== null || row.user_status !== 'active') return null;
  const now = clock.now();
  if (now >= row.expires_at || now >= row.idle_expires_at) return null;
  if (row.amr === 'breakglass' && !(await breakglassSessionLive(env, row.created_at, now)))
    return null;
  const roles = parseRoles(row.roles);
  if (roles.length === 0) return null;
  const life = lifetimeFor(roles, row.amr, row.client);
  // Rows made before the Polaris ID lifetimes shortened still carry the old stored expiries.
  if (
    (row.amr === 'oidc' || row.amr === 'org_sso') &&
    (now >= row.created_at + life.absoluteMs || now >= row.last_seen_at + life.idleMs)
  )
    return null;
  if (touch && now - row.last_seen_at >= life.touchEveryMs) {
    await repo.touchSession(env.DB, idHash, now, life.idleMs);
  }
  return {
    kind: 'session',
    userId: row.user_id,
    sessionId: idHash,
    roles,
    csrfSecret: row.csrf_secret,
    amr: row.amr,
    client: row.client,
    consoleUntil: row.console_until,
    authTime: row.auth_time,
    scopeOrg: row.scope_org_id,
    mode: 'live',
    expiresAt: Math.min(row.expires_at, row.idle_expires_at),
  };
}

export function createSessionStore(env: AppEnv, clock: Clock = systemClock): SessionStore {
  return { resolve: (cookieValue) => resolveSession(env, clock, cookieValue) };
}

export const revokeOne = (ctx: ServiceContext, idHash: string) =>
  repo.revokeSession(ctx.env.DB, idHash, ctx.clock.now());

export async function revokeAllForUser(
  ctx: ServiceContext,
  userId: string,
  exceptIdHash?: string,
): Promise<number> {
  const { count, jobs } = await repo.revokeUserSessions(ctx, userId, ctx.clock.now(), exceptIdHash);
  await ringCancelledJobs(
    ctx,
    jobs.map((j) => ({ orgId: j.orgId, mode: j.mode, scannerId: j.scannerId, jobId: j.id })),
  );
  return count;
}

/**
 * A person's access through one org ended (removed as a member, sponsor or developer, or signed out of it): their
 * org sign-on sessions for that org, CLI tokens there, staff sign-in and staff-link scanners there. Never their
 * Polaris ID sessions or another org's tokens. Returns the org sign-on sessions ended.
 */
export async function revokeOrgSsoSessions(
  ctx: ServiceContext,
  userId: string,
  orgId: string,
): Promise<number> {
  const { count, jobs } = await repo.revokeOrgSsoSessionRows(ctx, userId, orgId, ctx.clock.now());
  await endCliTokensOf(ctx, { userId, orgId }, 'org_access_ended');
  await ringCancelledJobs(
    ctx,
    jobs.map((j) => ({ orgId: j.orgId, mode: j.mode, scannerId: j.scannerId, jobId: j.id })),
  );
  return count;
}

/**
 * An org's sign-on lapsed (config changed, suspended, or one email domain suspended): the same end as
 * `revokeOrgSsoSessions` for every org sign-on person of the org, or of the domain (Polaris ID people keep theirs). Their CLI tokens there end too.
 * Runs after the change commits, which has already ended the session rows.
 */
export async function revokeOrgSsoAccess(
  ctx: ServiceContext,
  orgId: string,
  domain?: string,
): Promise<void> {
  const users = await repo.orgSsoUserIds(ctx.env.DB, orgId, domain);
  const { jobs } = await repo.revokeOrgSsoRows(
    ctx,
    orgId,
    domain ? { domain } : {},
    ctx.clock.now(),
  );
  for (const userId of users) await endCliTokensOf(ctx, { userId, orgId }, 'org_access_ended');
  await ringCancelledJobs(
    ctx,
    jobs.map((j) => ({ orgId: j.orgId, mode: j.mode, scannerId: j.scannerId, jobId: j.id })),
  );
}

/**
 * Ends a person's sessions, keeping `except`. A caller who signed in by email link ends only email-link
 * sessions: an inbox alone cannot end the same person's Polaris ID sessions.
 */
export const revokeSessionsFor = (
  ctx: ServiceContext,
  userId: string,
  strong: boolean,
  except?: string,
) =>
  strong
    ? revokeAllForUser(ctx, userId, except)
    : repo.revokeMagicLinkSessions(ctx.env.DB, userId, ctx.clock.now(), except);
