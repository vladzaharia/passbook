import type { ApiKeyAuth, SessionAuth } from '../../platform/auth.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { endCliToken } from '../api-keys/repo-cli.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { recordAudit } from '../audit/service.ts';
import type { AuditEntry } from '../audit/types.ts';
import type { CliEndAudit, EndedCliToken } from './repo-cli.ts';
import * as repo from './repo-cli.ts';

/**
 * `DELETE /cli/tokens/{id}` (`passbook logout`): a token ends itself, and a person ends a token of their own.
 * Any other id is not found.
 */
export async function logoutCliToken(
  ctx: ServiceContext,
  auth: ApiKeyAuth | SessionAuth,
  id: string,
): Promise<void> {
  const byDevice = auth.kind === 'api_key';
  if (
    byDevice
      ? auth.via !== 'cli' || auth.keyId !== id
      : !(await repo.ownsCliToken(ctx.env.DB, id, auth.userId))
  )
    throw new NotFoundError();
  if (await endCliToken(ctx.env.DB, id, 'logout', ctx.clock.now()))
    await recordAudit(ctx, {
      orgId: byDevice ? auth.orgId : null,
      actorType: byDevice ? 'api_key' : 'user',
      actorId: byDevice ? id : auth.userId,
      action: 'cli_token.revoked',
      targetType: 'api_key',
      targetId: id,
      detail: { reason: 'logout', by: byDevice ? 'device' : 'person' },
    });
}

/** The audit statement of one token end; it is batched with the end itself. */
const endAudit =
  (
    ctx: ServiceContext,
    entry: (row: EndedCliToken) => Pick<AuditEntry, 'actorType' | 'actorId' | 'detail'>,
  ): CliEndAudit =>
  (row, condition, params) =>
    auditStmtWhere(
      ctx.env.DB,
      ctx,
      {
        orgId: row.org_id,
        action: 'cli_token.revoked',
        targetType: 'api_key',
        targetId: row.token_id,
        ...entry(row),
      },
      condition,
      params,
    );

/**
 * The kill switch (`POST /platform/cli-tokens/revoke`): every CLI token, or those of one org or person.
 * Each token's end and audit row commit together, 40 tokens a batch; a very large sweep that fails partway
 * has audited what it ended, and a retry continues until it returns 0.
 */
export async function revokeCliTokens(
  ctx: ServiceContext,
  admin: { userId: string },
  where: { orgId?: string | undefined; userId?: string | undefined },
): Promise<number> {
  const ended = await repo.endCliTokensWhere(
    ctx.env.DB,
    {
      ...(where.orgId !== undefined ? { orgId: where.orgId } : {}),
      ...(where.userId !== undefined ? { userId: where.userId } : {}),
    },
    'kill_switch',
    ctx.clock.now(),
    endAudit(ctx, () => ({
      actorType: 'user',
      actorId: admin.userId,
      detail: { reason: 'kill_switch', by: 'platform' },
    })),
  );
  if (ended.length === 0)
    await recordAudit(ctx, {
      orgId: where.orgId ?? null,
      actorType: 'user',
      actorId: admin.userId,
      action: 'cli_token.revoked',
      targetType: 'cli_token',
      detail: {
        reason: 'kill_switch',
        by: 'platform',
        count: 0,
        ...(where.userId !== undefined ? { userId: where.userId } : {}),
      },
    });
  return ended.length;
}

const systemEnd = (reason: string) => ({
  actorType: 'system' as const,
  detail: { reason, by: 'system' },
});

/** A person signed out everywhere, their sandbox was reset, or their access to an org ended: their CLI tokens end with it. */
export async function endCliTokensOf(
  ctx: ServiceContext,
  where: { userId: string } | { orgId: string } | { userId: string; orgId: string },
  reason: 'sign_out_everywhere' | 'sandbox_reset' | 'org_access_ended',
) {
  const ended = await repo.endCliTokensWhere(
    ctx.env.DB,
    where,
    reason,
    ctx.clock.now(),
    endAudit(ctx, () => systemEnd(reason)),
  );
  return ended.length;
}

/** Ends approved keys nobody collected (cron). */
export async function endUnclaimedCliTokens(ctx: ServiceContext): Promise<number> {
  const ended = await repo.endUnclaimedCliTokens(
    ctx.env.DB,
    ctx.clock.now(),
    endAudit(ctx, () => systemEnd('unclaimed')),
  );
  return ended.length;
}
