import { AppError, ConflictError, UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { finalRefusal } from './act-fast-denial.ts';
import { StaleScanAuthority } from './act-override.ts';
import { passRaced, ScanAttemptRaced, staleActorRefusal } from './act-stale-refusal.ts';
import type { CredentialTombstoneSnapshot } from './credential-input.ts';
import type { ScanActor } from './guard.ts';
import { notAcceptedOutcome, unknownOutcome } from './outcome.ts';
import { isOverrideOnceViolation } from './override-scope.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';
import { scannerRefusal } from './scanner-credential-lost.ts';
import { tagRefusal } from './tag-scan.ts';

/** The refusal or the outcome an action's failure settles to; rethrows what is not one. */
export async function settleActFailure(
  ctx: ServiceContext,
  actor: ScanActor,
  error: unknown,
  credentials: CredentialTombstoneSnapshot | null,
  held: boolean,
): Promise<ScanEvaluation> {
  // A scanner whose scope accepts nothing (an invalid or empty event-bound session) is told so.
  const accepts =
    actor.principal !== 'scanner' ||
    actor.templateIds.length > 0 ||
    actor.settings.acceptAllTemplates;
  // Authority lost mid-request is the actor's drift (401 only for a lost credential). A claimed
  // attempt that raced the pass is retried with the same key; a replay or claim that cannot be
  // proven stays masked.
  // A SUN read used in between: the claim's counter check refused it, so no scan was opened.
  if (error instanceof AppError && error.code === 'TAG_SUN_REPLAY') {
    ctx.log.info('scan.tag_refused', { orgId: actor.orgId, code: 'TAG_SUN_REPLAY' });
    return {
      outcome: tagRefusal('tag_invalid'),
      evaluatedSnapshot: null,
      credentialContext: credentials,
    };
  }
  if (error instanceof StaleScanAuthority) {
    const raced = error instanceof ScanAttemptRaced;
    const refusal = await staleActorRefusal(ctx, actor, raced);
    if (refusal) throw finalRefusal(refusal, held);
    if (!accepts) return notAcceptedOutcome(credentials);
    if (raced) throw passRaced();
    return unknownOutcome(credentials);
  }
  if (error instanceof UnavailableError && error.code === 'CREDENTIAL_REF_KEYSET_UNAVAILABLE')
    return accepts ? unknownOutcome(credentials) : notAcceptedOutcome(credentials);
  // Another override holds this heads-up (pending or won): `scans_override_once` at the claim.
  if (isOverrideOnceViolation(error))
    throw new ConflictError('Someone else already let them in.', 'SCAN_OVERRIDE_TAKEN');
  throw finalRefusal(await scannerRefusal(ctx, actor, error), held);
}
