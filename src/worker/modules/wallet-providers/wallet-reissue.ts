import { QUEUE_QUERY_BUDGET } from '../../jobs/query-budget.ts';
import type { JobOf } from '../../jobs/types.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { toDto } from '../operations/dto.ts';
import { progressOf } from '../operations/progress.ts';
import { rowById } from '../operations/repo.ts';
import { tryStartOrgOperation } from '../operations/start-org.ts';
import { OrgActor } from '../orgs/org-actor.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { getWalletInstanceById } from './instance.ts';
import type { WalletMode, WalletProvider } from './instance-types.ts';
import { reconcileWalletInstance } from './lifecycle.ts';
import {
  claimReissueStep,
  countReissueInstances,
  listReissueInstanceIds,
  markReissueStepSent,
  purgeReissueSteps,
  type ReissueScope,
} from './repo-wallet-reissue.ts';
import { reissueStarterStill } from './wallet-reissue-starter.ts';

/**
 * Queries one copy's reconcile spends, measured in wallet-reissue.test.ts (which fails if it grows past this).
 * A run is a whole queue invocation (`estimateQueries`), so its batch is what fits the budget at that cost.
 */
export const QUERIES_PER_COPY = 40;
export const REISSUE_BATCH = Math.floor((QUEUE_QUERY_BUDGET - 60) / QUERIES_PER_COPY);
/**
 * One run's copies are about what the minute drain sends (30 operations a minute, voids first and every org in
 * turn, repo-instance.ts), so a reissue is paced to leave the queue free instead of filling it.
 */
export const PACE_SECONDS = 40;
/** A copy that fails is tried again from itself; after this many tries it is skipped, logged, and the rest go on. */
export const MAX_COPY_FAILURES = 3;

/**
 * Wallet reissue, the Google and Samsung twin of the Apple bulk reissue: every active copy of the org's passes
 * in this wallet and mode (of one template, when named) is recompiled and sent again under a new operation,
 * so a changed release, art or compiler reaches cards whose passes did not change. Passes nobody has added
 * to a wallet have no copy yet and are left to the first tap (Q4). The chain runs to the last copy, paced.
 */
export async function startWalletReissue(
  ctx: ServiceContext,
  scope: ReissueScope,
  /** Reports the run as an operation: a new one for this actor, or the one a retry restarts. */
  operation?: {
    actor: { type: 'user' | 'api_key' | 'system'; id: string | null };
    existing?: { id: string; attempt: number };
    /** A resend or retry names a chain of its own: the first chain's claimed steps would cut it short. */
    fresh?: true;
    /** A request, not a retry: record `wallet.reissue` once the copies are counted and before the work is queued. */
    audit?: true;
  },
): Promise<{ reissueId: string; instances: number; operationId: string | null }> {
  const instances = await countReissueInstances(ctx.env.DB, scope);
  if (operation?.audit)
    await recordAudit(ctx, {
      orgId: scope.orgId,
      actorType: operation.actor.type,
      actorId: operation.actor.id,
      action: 'wallet.reissue',
      targetType: 'org',
      targetId: scope.orgId,
      detail: {
        provider: scope.provider,
        templateId: scope.templateId ?? null,
        instances,
        requested: true,
      },
    });
  const op =
    operation && instances > 0
      ? (operation.existing ??
        (await tryStartOrgOperation(ctx, operation.actor, {
          kind: 'wallet.reissue',
          orgId: scope.orgId,
          mode: scope.mode as WalletMode,
          target: {
            type: 'wallet-provider',
            id: scope.templateId ? `${scope.provider}:${scope.templateId}` : scope.provider,
          },
        })))
      : null;
  if (operation?.audit && instances > 0 && !op)
    await recordAudit(ctx, {
      orgId: scope.orgId,
      actorType: operation.actor.type,
      actorId: operation.actor.id,
      action: 'wallet.reissue',
      targetType: 'org',
      targetId: scope.orgId,
      detail: {
        provider: scope.provider,
        templateId: scope.templateId ?? null,
        refused: 'OPERATION_START_FAILED',
      },
    });
  // The first attempt's chain is named for the operation; a retry gets a chain (and update keys) of its own.
  const reissueId = !op
    ? ctx.ids.id()
    : operation?.fresh
      ? `${op.id}-${ctx.ids.token(6)}`
      : op.attempt > 1
        ? `${op.id}-r${op.attempt}`
        : op.id;
  if (op) {
    const copies = progressOf(ctx, op.id, op.attempt).step('copies');
    copies.total(instances);
    await copies.count(0);
  }
  if (instances > 0)
    await ctx.env.JOBS.send({
      kind: 'wallet.reissue',
      reissueId,
      orgId: scope.orgId,
      mode: scope.mode as WalletMode,
      provider: scope.provider as WalletProvider,
      ...(scope.templateId === undefined ? {} : { templateId: scope.templateId }),
      ...(op ? { operationId: op.id, attempt: op.attempt, total: instances, done: 0 } : {}),
      ...(operation && operation.actor.type !== 'system' && operation.actor.id
        ? { starter: { type: operation.actor.type, id: operation.actor.id } }
        : {}),
    });
  ctx.log.info('wallet.reissue_queued', {
    orgId: scope.orgId,
    provider: scope.provider,
    instances,
  });
  return { reissueId, instances, operationId: op?.id ?? null };
}
