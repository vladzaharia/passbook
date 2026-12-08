import type { z } from 'zod';
import type { OrgSsoConfigSchema } from '../../../shared/contracts/org-sso.ts';
import type { OrgSsoEnforceResultSchema } from '../../../shared/contracts/org-sso-lifecycle.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { revokeOrgSsoAccess } from '../auth/sessions.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { endCliTokensOf } from '../workbench/cli-revoke.ts';
import { mailOrgSsoChange } from './notice.ts';
import * as repo from './repo.ts';
import * as enforce from './repo-enforce.ts';
import { getOrgSso } from './service.ts';

type Result = z.infer<typeof OrgSsoEnforceResultSchema>;
type Config = z.infer<typeof OrgSsoConfigSchema>;

const NONE = { apiKeys: 0, cli: 0, workbench: 0, sessions: 0 };

async function load(ctx: ServiceContext, orgId: string): Promise<repo.ConfigRow> {
  const config = await repo.getConfig(ctx.env.DB, orgId);
  if (!config) throw new NotFoundError('Org sign-on is not set up.', 'ORG_SSO_NOT_CONFIGURED');
  return config;
}

const wrongState = (want: string) =>
  new ConflictError(`Org sign-on must be ${want} first.`, 'ORG_SSO_STATE');

function entry(
  actor: Actor,
  config: repo.ConfigRow,
  action: string,
  detail: Record<string, unknown>,
) {
  return {
    ...auditActor(actor),
    orgId: config.org_id,
    action,
    targetType: 'org_sso_config',
    targetId: config.id,
    detail,
  };
}

/** Moves the config one step; the batch refuses when it changed since it was read. */
async function move(
  ctx: ServiceContext,
  actor: Actor,
  config: repo.ConfigRow,
  to: repo.ConfigRow['state'],
  opts: Pick<enforce.Transition, 'from' | 'tested' | 'endSessions'>,
  action: string,
  detail: Record<string, unknown>,
): Promise<void> {
  const moved = await enforce.transition(
    ctx,
    {
      configId: config.id,
      orgId: config.org_id,
      version: config.version,
      to,
      ...opts,
    },
    entry(actor, config, action, detail),
  );
  if (!moved)
    throw new ConflictError('Org sign-on changed. Reload and try again.', 'ORG_SSO_STATE');
}

export async function enableOrgSso(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
): Promise<Config> {
  const config = await load(ctx, orgId);
  if (config.state !== 'tested') throw wrongState('tested');
  await move(
    ctx,
    actor,
    config,
    'enabled',
    { from: ['tested'], tested: false, endSessions: false },
    'org_sso.enabled',
    {},
  );
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'enabled'));
  return getOrgSso(ctx, orgId);
}

/**
 * Org sign-on becomes the only way in. Needs a test newer than the last change to the config. Members' personal and
 * member keys, Workbench member tokens and CLI tokens end first (exempt admins and org integration keys keep theirs),
 * then the state moves with its audit row, which lists the counts. The keys go first because the caller's own
 * Polaris ID session is fenced the moment the state commits.
 */
export async function enforceOrgSso(
  ctx: ServiceContext,
  actor: Actor,
  authority: TenantPassWrite,
  orgId: string,
): Promise<Result> {
  const config = await load(ctx, orgId);
  if (config.state !== 'enabled') throw wrongState('enabled');
  if (config.tested_at === null || config.tested_at < config.updated_at)
    throw new ConflictError('Test org sign-on again before enforcing it.', 'ORG_SSO_UNTESTED');
  const reach = await enforce.reach(ctx.env.DB, orgId);
  const apiKeys = await enforce.revokeMemberKeys(
    ctx,
    authority,
    orgId,
    entry(actor, config, 'org_sso.keys_revoked', {}),
  );
  let cliTokens = 0;
  for (const userId of reach.cliUsers)
    cliTokens += await endCliTokensOf(ctx, { userId, orgId }, 'org_access_ended');
  const memberTokens = await enforce.bumpMemberEpochs(ctx.env.DB, orgId, ctx.clock.now());
  const revoked = { ...NONE, apiKeys, cli: cliTokens, workbench: memberTokens };
  await move(
    ctx,
    actor,
    config,
    'enforced',
    { from: ['enabled'], tested: true, endSessions: false },
    'org_sso.enforced',
    // The audit redactor masks names that read like credentials, so the counts go under plain ones.
    { ended: { keys: apiKeys, cli: cliTokens, workbench: memberTokens } },
  );
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'enforced'));
  return { config: await getOrgSso(ctx, orgId), revoked };
}

async function back(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  from: repo.ConfigRow['state'][],
  to: 'enabled' | 'tested',
  action: string,
  change: 'unenforced' | 'disabled',
): Promise<Result> {
  const config = await load(ctx, orgId);
  if (!from.includes(config.state)) throw wrongState(from.join(' or '));
  const { ssoSessions } = await enforce.reach(ctx.env.DB, orgId);
  await move(ctx, actor, config, to, { from, tested: false, endSessions: true }, action, {
    ended: { sessions: ssoSessions },
  });
  await revokeOrgSsoAccess(ctx, orgId);
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, change));
  return { config: await getOrgSso(ctx, orgId), revoked: { ...NONE, sessions: ssoSessions } };
}

/** Back to enabled: Polaris ID and email sign-in work again; org sign-on sessions end. */
export const unenforceOrgSso = (ctx: ServiceContext, actor: Actor, orgId: string) =>
  back(ctx, actor, orgId, ['enforced'], 'enabled', 'org_sso.unenforced', 'unenforced');

/** Back to tested: nobody signs in through the org; its sessions end. The config stays. */
export const disableOrgSso = (ctx: ServiceContext, actor: Actor, orgId: string) =>
  back(ctx, actor, orgId, ['enabled', 'enforced'], 'tested', 'org_sso.disabled', 'disabled');
