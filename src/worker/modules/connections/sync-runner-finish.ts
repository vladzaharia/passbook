import type { ServiceContext } from '../../platform/service-context.ts';
import { closeRun } from './health.ts';
import type { SyncRunParams } from './sync-runner.ts';
import { assertSyncAuthority } from './sync-runner-validation.ts';

type Outcome = Omit<
  Parameters<typeof closeRun>[2],
  'runId' | 'instanceId' | 'orgId' | 'generation' | 'source' | 'credentialKeysetCommitment'
>;

export async function closeSyncRun(sctx: ServiceContext, p: SyncRunParams, outcome: Outcome) {
  await assertSyncAuthority(sctx, p);
  return closeRun(
    sctx,
    p.connectionId,
    {
      runId: p.runId,
      instanceId: p.instanceId,
      orgId: p.orgId,
      generation: p.generation,
      source: 'workflow',
      credentialKeysetCommitment: p.credentialKeysetCommitment,
      ...outcome,
    },
    // A backfill is a record of the run only: it never moves health, the breaker or the schedule.
    p.window ? { countsForBreaker: false, reschedule: false } : { countsForBreaker: true },
  );
}
