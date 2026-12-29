import type {
  TemplateRelease,
  TemplateReleaseScope,
} from '../../../shared/contracts/template-releases.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireProfileActivation } from '../people/profile-rollout.ts';
import type { TemplateAuthority } from './access.ts';
import { stylesOf } from './package/slots.ts';
import { clearTemplateCache } from './registry.ts';
import { approvalMatches } from './releases-candidate.ts';
import { changed, repositoryScope, toRelease } from './releases-domain.ts';
import { getTemplate, getVersion } from './repo.ts';
import { userNames } from './repo-release-names.ts';
import { writeRelease } from './repo-release-write.ts';
import {
  type ApprovalRow,
  type CandidateRow,
  getLatestRelease,
  getRelease,
  versionPlace,
} from './repo-releases.ts';
import { assertStampsFit } from './stamps.ts';

export async function commitRelease(
  ctx: ServiceContext,
  authority: TemplateAuthority,
  candidate: CandidateRow,
  approval: ApprovalRow,
  scope: TemplateReleaseScope,
  expectedGeneration: number,
  action: 'release' | 'rollback',
  targetReleaseId: string | null,
  expectedStatus: 'active' | 'archived',
  reason: string | null,
): Promise<TemplateRelease> {
  if (!approvalMatches(approval, candidate)) throw changed();
  const db = ctx.env.DB;
  const head = await getLatestRelease(db, repositoryScope(candidate.templateId, scope));
  if ((head?.generation ?? 0) !== expectedGeneration) throw changed();
  const version = await getVersion(db, candidate.templateId, candidate.version);
  const template = await getTemplate(db, candidate.templateId);
  if (!version) throw changed();
  if (action === 'release' && version.manifest.scan?.profileChecks?.some((check) => check.required))
    requireProfileActivation(ctx, scope.orgId, scope.mode);
  await assertStampsFit(ctx, candidate.templateId, scope, version.manifest);
  const templateMetadata = {
    name: version.manifest.name,
    description: version.manifest.description ?? null,
    styles: stylesOf(version.passJson),
  };
  // The version's place by age, as the console names it ("v3"): the audit trail reads it without a lookup.
  const place = await versionPlace(db, candidate.templateId, version.createdAt);
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const ownsTemplate = scope.mode === 'live' && template?.orgId === candidate.orgId;
  try {
    await writeRelease(
      ctx,
      authority,
      {
        id,
        candidate,
        approvalId: approval.id,
        expectedGeneration,
        expectedReleaseId: head?.id ?? null,
        targetReleaseId,
        action,
        expectedStatus,
        createdBy: authority.userId,
        createdAt: now,
        metadata: ownsTemplate ? templateMetadata : null,
      },
      {
        releaseId: id,
        candidateId: candidate.id,
        approvalId: approval.id,
        candidateHash: candidate.candidateHash,
        mode: scope.mode,
        provider: scope.provider,
        version: candidate.version,
        ...(place > 0 ? { versionNumber: place } : {}),
        generation: expectedGeneration + 1,
        targetReleaseId,
        ...(reason === null ? {} : { reason }),
      },
    );
  } catch (error) {
    const classified = classifyD1Error(error, { triggers: true });
    if (
      classified?.kind === 'trigger' &&
      classified.detail === 'profile sharing policy unavailable'
    )
      throw new ConflictError(
        'Detail sharing changed or is unavailable. Review the policy.',
        'TEMPLATE_RELEASE_CONFLICT',
      );
    throw error;
  }
  clearTemplateCache(ctx.env, candidate.templateId);
  const created = await getRelease(db, id);
  if (!created) throw new Error('Committed template release was not found.');
  return toRelease(created, await userNames(db, [created.createdBy], scope.orgId, false));
}
