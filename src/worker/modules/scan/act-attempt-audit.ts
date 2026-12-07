import type { Mode } from '../../../shared/contracts/common.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { typedQuadMiss } from '../quad-codes/caps.ts';
import { StaleScanAuthority } from './act-override.ts';
import type { CredentialTombstoneSnapshot } from './credential-input.ts';
import { passSnapshotFence } from './repo-act-pass-fence.ts';
import type { Stop } from './resolve.ts';

/** Retain an inactive pass for audit only when its captured candidate still matches. */
export function stoppedAuditPass(
  evaluated: Stop,
  credentials: CredentialTombstoneSnapshot,
): Pass | null {
  let auditPass = null;
  if (evaluated.auditPassId || evaluated.auditPassSnapshot) {
    const snapshot = evaluated.auditPassSnapshot;
    if (!evaluated.auditPassId || !snapshot) throw new StaleScanAuthority();
    const candidate = evaluated.auditCandidate;
    const fields = [
      'orgId',
      'mode',
      'identityId',
      'serial',
      'templateId',
      'templateVersion',
      'releaseId',
      'version',
      'revision',
      'linkGeneration',
      'credentialGeneration',
      'lifecycleGeneration',
      'imageGeneration',
      'status',
      'removedAt',
      'deletedAt',
      'testDataQuarantined',
      'connectionId',
    ] as const;
    if (
      !candidate ||
      candidate.credentialKeysetCommitment !== credentials.credentialKeysetCommitment ||
      candidate.transferPending !== false ||
      snapshot.transferPending !== false ||
      candidate.connectionGeneration !== snapshot.connectionGeneration ||
      candidate.passJsonSnapshot !== snapshot.passJsonSnapshot ||
      candidate.identityPassTypeIdentifier !== snapshot.identityPassTypeIdentifier ||
      candidate.identityTeamIdentifier !== snapshot.identityTeamIdentifier ||
      candidate.identityRevision !== snapshot.identityRevision ||
      candidate.activeTemplateVersion !== snapshot.activeTemplateVersion ||
      // No release comparison: the snapshot and the candidate come from one read, so it could not
      // fail. The commit grant (`scanPassChecks`, the template usable check) is the release gate.
      // Not `templateRevision` (`config_revision`): a rename is not door authority (R8).
      candidate.orgRevision !== snapshot.orgRevision ||
      fields.some((field) => candidate.pass[field] !== snapshot[field])
    )
      throw new StaleScanAuthority();
    auditPass = candidate.pass;
  }
  return auditPass;
}

/** The pass fence of a stop that read no action: from the evaluated Found, or the audit snapshot. */
export function stoppedPassFence(ctx: ServiceContext, evaluated: Stop, pass: Pass) {
  const policy = evaluated.auditPassSnapshot ?? evaluated;
  return passSnapshotFence(
    ctx.env.DB,
    pass,
    evaluated.found?.checkInRules,
    evaluated.connectionGeneration,
    evaluated.found?.activeVersion ?? policy.activeTemplateVersion ?? undefined,
    evaluated.found?.orgRevision ?? policy.orgRevision,
    evaluated.found?.templateRevision ?? policy.templateRevision,
    ctx.clock.now(),
    ctx.env,
    evaluated.found ?? policy,
    evaluated.found?.liveCandidate?.templateSnapshot?.raw ??
      evaluated.auditCandidate?.templateSnapshot?.raw,
  );
}

/** A refusal that counts toward the scanner's miss streak: no pass, a replaced code or an expired LiveCode. */
export const countsAsMiss = (reason: string | undefined) =>
  reason === 'not_found' || reason === 'code_replaced' || reason === 'code_expired';

/** The stop's miss flags: the streak count, and a QuadCode listing apart from plain misses. */
export async function missFlags(
  env: object,
  actor: { orgId: string; mode: Mode },
  input: { method?: string; code?: string },
  reason: string | undefined,
) {
  return {
    countMiss: countsAsMiss(reason),
    quadMiss: await typedQuadMiss(env, actor, input, reason),
  };
}
