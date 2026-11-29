import type { ApiKeyAuth, ApiScope, SessionAuth } from '../../../platform/auth-types.ts';
import { AppError } from '../../../platform/errors-core.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { type ReissuePrincipal, reissuePrincipalValid } from '../../passes/repo-bulk-principal.ts';
import { proveRunAuthority, type ToolScope } from '../tools/index.ts';
import { keyScopes, type LoopRun, membershipRoles } from './repo-loop.ts';

/** The principal captured when the run started, or null when none was stored or it does not parse. */
export function principalOf(
  ctx: ServiceContext,
  run: LoopRun,
  runId: string,
): ReissuePrincipal | null {
  if (!run.principal) return null;
  try {
    return JSON.parse(run.principal) as ReissuePrincipal;
  } catch {
    ctx.log.error('ai.run.principal_unreadable', { runId, code: 'AI_PRINCIPAL_UNREADABLE' });
    return null;
  }
}

/**
 * The starter still holds what it started with (architecture 3b): an unrevoked membership or live key at
 * its captured revisions, and still holds the run's own capability (templates:author), the same proof the
 * tools run. Checked at the start of every step; a missing principal fails closed.
 */
export async function principalLive(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
  run: LoopRun,
): Promise<boolean> {
  const principal = principalOf(ctx, run, runId);
  if (!principal) return false;
  let live = await reissuePrincipalValid(ctx.env.DB, orgId, principal, ctx.clock.now());
  if (live) live = await holdsAuthority(ctx, orgId, runId, run);
  if (!live)
    ctx.log.warn('ai.run.principal_revoked', { orgId, runId, code: 'AI_PRINCIPAL_REVOKED' });
  return live;
}

/** What the tools and the apply run as: the starter's own roles or scopes, always in Test mode. */
export async function scopeOf(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
  run: LoopRun,
): Promise<ToolScope | null> {
  const principal = principalOf(ctx, run, runId);
  if (!principal) return null;
  const db = ctx.env.DB;
  let auth: SessionAuth | ApiKeyAuth | null = null;
  if (principal.kind === 'api_key') {
    const scopes = await keyScopes(db, orgId, principal.keyId);
    if (scopes)
      auth = {
        kind: 'api_key',
        keyId: principal.keyId,
        orgId: principal.keyOrgId,
        scopes: scopes as ApiScope[],
        mode: 'test',
      };
  } else {
    const roles =
      principal.kind === 'membership'
        ? await membershipRoles(db, orgId, principal.membershipId)
        : ['admin'];
    if (roles)
      auth = {
        kind: 'session',
        userId: principal.userId,
        sessionId: `assistant:${runId}`,
        roles: roles as SessionAuth['roles'],
        csrfSecret: '',
        amr: 'oidc',
        mode: 'test',
      };
  }
  if (!auth) return null;
  return {
    runId,
    orgId,
    auth,
    kind: run.kind,
    templateId: run.targetKind === 'template' ? run.targetId : null,
  };
}

async function holdsAuthority(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
  run: LoopRun,
): Promise<boolean> {
  const scope = await scopeOf(ctx, orgId, runId, run);
  if (!scope) return false;
  try {
    await proveRunAuthority(ctx, scope);
    return true;
  } catch (error) {
    if (error instanceof AppError && error.status < 500) return false;
    throw error;
  }
}
