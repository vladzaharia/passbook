import type { z } from 'zod';
import type { IdpIssue, IdpStatusSchema } from '../../../shared/contracts/idp-status.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { configuredNames } from '../auth/service.ts';
import { idpClient, idpConfigured } from './client.ts';
import { idpCodeOf } from './errors.ts';
import { openDriftCounts } from './repo-drift.ts';
import { anyLiveGrant } from './repo-role-grants.ts';
import { breakerOpen } from './repo-scim.ts';
import { lastScimChange } from './repo-user-access.ts';
import { BREAKER_KEY, BREAKER_LATCH_MS } from './scim-effects.ts';
import type { IdpHealth } from './types.ts';

type Status = z.infer<typeof IdpStatusSchema>;

/** Codes Set up repairs. */
const SETUP_FIXES = new Set([
  'role_unplaced',
  'signups_not_token',
  'email_verification_not_required',
  'client_open',
  'custom_group_on_client',
]);
/** Codes only a change to the connector config and a deploy repairs. */
const DEPLOY_FIXES = new Set([
  'group_admin_name',
  'group_protected',
  'binding_absent',
  'binding_outdated',
]);

function issueOf(entry: string, blocks: boolean): IdpIssue {
  const [code = entry, role] = entry.split(':');
  return {
    code,
    role: role ?? null,
    severity: blocks ? 'blocks_setup' : 'warning',
    fix: SETUP_FIXES.has(code)
      ? 'setup'
      : DEPLOY_FIXES.has(code) || code.startsWith('env_')
        ? 'deploy'
        : 'owner',
  };
}

/** Every problem the binding reported, once each, the ones that stop a run first. */
const issuesOf = (entries: string[], setupBlock: string[]): IdpIssue[] =>
  [...new Set([...setupBlock, ...entries])].map((e) => issueOf(e, setupBlock.includes(e)));

/** No live admin grant and no pin: nobody is platform admin until the first admin-group sign-in bootstraps a grant. */
async function noAdminIssues(ctx: ServiceContext): Promise<string[]> {
  if (configuredNames(ctx.env, 'OIDC_PLATFORM_ADMIN_SUBJECTS').length > 0) return [];
  return (await anyLiveGrant(ctx.env.DB, 'platform_admin')) ? [] : ['no_platform_admin'];
}

/** Connected, state, mode, freeze, key expiry, issues, sign-up and app facts, budgets, the last SCIM change and open differences. A page-level state even when the binding is absent or silent. */
export async function idpStatus(ctx: ServiceContext): Promise<Status> {
  const db = ctx.env.DB;
  const drift: Record<string, number> = {};
  for (const row of await openDriftCounts(db)) drift[row.kind] = row.n;
  const noAdmin = await noAdminIssues(ctx);
  const base = {
    transport: 'service_binding' as const,
    lastScimAt: await lastScimChange(db),
    drift,
    breakerOpen: await breakerOpen(db, BREAKER_KEY, ctx.clock.now(), BREAKER_LATCH_MS),
  };
  const down = (state: 'absent' | 'unreachable' | 'auth', code: string): Status => ({
    ...base,
    connected: false,
    state,
    layout: null,
    origin: state === 'absent' ? null : (ctx.env.OIDC_ISSUER ?? null),
    mode: null,
    frozen: null,
    keyExpiresAt: null,
    problems: [],
    setupBlock: [code],
    issues: issuesOf(noAdmin, [code]),
    signup: null,
    client: null,
    budget: {},
    protectedMembers: null,
  });
  if (!idpConfigured(ctx.env)) return down('absent', 'binding_absent');
  let h: IdpHealth;
  try {
    h = await idpClient(ctx.env, ctx.log).health();
  } catch (error) {
    const code = idpCodeOf(error);
    ctx.log.warn('idp.status_failed', { code: code ?? 'IDP_UNAVAILABLE' });
    return code === 'IDP_AUTH'
      ? down('auth', 'idp_auth')
      : down('unreachable', 'binding_unreachable');
  }
  const problems = [...h.unsafe, ...h.warnings];
  const extra = [...(h.frozen ? ['frozen'] : []), ...(h.layoutSuspect ? ['layout_suspect'] : [])];
  return {
    ...base,
    connected: true,
    state: 'ok',
    layout: h.layout,
    origin: ctx.env.OIDC_ISSUER ?? null,
    mode: h.mode,
    frozen: h.frozen,
    keyExpiresAt: h.keyExpiresAt,
    problems,
    setupBlock: h.setupBlock,
    issues: issuesOf([...extra, ...problems, ...noAdmin], h.setupBlock),
    signup: h.signup,
    client: h.client,
    budget: h.budget,
    protectedMembers: h.features.protectedMembers,
  };
}
