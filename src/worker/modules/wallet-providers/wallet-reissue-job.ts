import type { JobOf } from '../../jobs/types.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { toDto } from '../operations/dto.ts';
import { progressOf } from '../operations/progress.ts';
import { rowById } from '../operations/repo.ts';
import { OrgActor } from '../orgs/org-actor.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { getWalletInstanceById } from './instance.ts';
import { reconcileWalletInstance } from './lifecycle.ts';
import {
  claimReissueStep,
  listReissueInstanceIds,
  markReissueStepSent,
  purgeReissueSteps,
  type ReissueScope,
} from './repo-wallet-reissue.ts';
import { MAX_COPY_FAILURES, PACE_SECONDS, REISSUE_BATCH } from './wallet-reissue.ts';
import { reissueStarterStill } from './wallet-reissue-starter.ts';

const STEP_KEEP_MS = 3 * 86_400_000;

/** `wallet.reissue`: one page of the scope, then the next after `after`. Idempotent under redelivery. */
export async function handleWalletReissue(
  job: JobOf<'wallet.reissue'>,
  ctx: ServiceContext,
): Promise<void> {
  const db = ctx.env.DB;
  const progress = progressOf(ctx, job.operationId, job.attempt ?? 1);
  const copies = progress.step('copies');
  if (job.total !== undefined) copies.total(job.total);
  const scope: ReissueScope = {
    orgId: job.orgId,
    mode: job.mode,
    provider: job.provider,
    templateId: job.templateId,
  };
  try {
    await requireCredentialRefKeyset(db, ctx.env);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.error('wallet.reissue_keyset_unavailable', { code: error.code });
    await progress.fail(new AppError('WALLET_REISSUE_KEYSET', 503, 'Credentials are unavailable.'));
    return;
  }
  // The starter rides in the job, so a run with no operation row is still proved; a row that is missing fails closed.
  let starter: { type: 'user' | 'api_key' | 'system'; id: string | null } | null =
    job.starter ?? null;
  if (!starter && job.operationId) {
    const row = await rowById(db, job.operationId);
    starter = row ? toDto(row).startedBy : { type: 'user', id: null };
  }
  const starterActor =
    starter?.type === 'user' && starter.id ? OrgActor.unscoped(starter.id) : null;
  if (starter && !(await reissueStarterStill(ctx, starter, job.orgId, starterActor))) {
    ctx.log.warn('wallet.reissue_starter_revoked', {
      orgId: job.orgId,
      operationId: job.operationId,
      code: 'OPERATION_STARTER_REVOKED',
    });
    await progress.fail(
      new AppError(
        'OPERATION_STARTER_REVOKED',
        403,
        'Whoever started this can no longer update passes. Start a new update.',
      ),
    );
    return;
  }
  const ids = await listReissueInstanceIds(db, scope, job.after ?? '', REISSUE_BATCH);
  let done = job.after ?? '';
  let skipped = job.skipped ?? 0;
  let sent = job.done ?? 0;
  for (const instanceId of ids) {
    try {
      const instance = await getWalletInstanceById(db, { ...scope, instanceId });
      // The operation's key carries the reissue id: a redelivered job finds its operations and adds none.
      if (instance) await reconcileWalletInstance(ctx, instance, undefined, false, job.reissueId);
    } catch {
      const failures = job.failedId === instanceId ? (job.failures ?? 0) + 1 : 1;
      if (failures < MAX_COPY_FAILURES) {
        ctx.log.warn('wallet.reissue_instance_failed', {
          code: 'WALLET_REISSUE_INSTANCE',
          failures,
        });
        // Resume from the failed copy, not after it.
        await continueReissue(ctx, job, {
          after: done,
          failedId: instanceId,
          failures,
          done: sent,
          skipped,
        });
        return;
      }
      ctx.log.error('wallet.reissue_instance_skipped', {
        code: 'WALLET_REISSUE_SKIPPED',
        failures,
      });
      skipped++;
    }
    done = instanceId;
    sent++;
  }
  await copies.count(sent);
  if (ids.length < REISSUE_BATCH) {
    await purgeReissueSteps(db, ctx.clock.now() - STEP_KEEP_MS);
    await copies.done();
    await progress.succeed({
      href: null,
      ids: { updated: String(sent - skipped), skipped: String(skipped) },
    });
    return;
  }
  await continueReissue(ctx, job, { after: done, done: sent, skipped });
}

async function continueReissue(
  ctx: ServiceContext,
  job: JobOf<'wallet.reissue'>,
  next: { after: string; failedId?: string; failures?: number; done?: number; skipped?: number },
): Promise<void> {
  const step = `${next.after}|${next.failures ?? 0}`;
  const now = ctx.clock.now();
  if (!(await claimReissueStep(ctx.env.DB, { reissueId: job.reissueId, step, now }))) return;
  const { failedId: _f, failures: _n, ...rest } = job;
  await ctx.env.JOBS.send({ ...rest, ...next }, { delaySeconds: PACE_SECONDS });
  await markReissueStepSent(ctx.env.DB, { reissueId: job.reissueId, step, now });
}
