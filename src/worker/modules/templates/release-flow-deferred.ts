import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { DeferredMemberAuthority, TemplateCapability } from './access.ts';
import { approveCandidateAs, createCandidateAs, publishReleaseAs } from './releases.ts';
import { approvalMatches } from './releases-candidate.ts';
import { writable } from './releases-domain.ts';
import { getTemplate } from './repo.ts';
import { getActiveRelease, getCandidate, listApprovals } from './repo-releases.ts';

/**
 * A Test release for work with no session (the pass assistant's apply), alone: the author approves their
 * own version in Test as `releaseTemplate` does for a person who may review and publish. Each step is its
 * own grant under `as(capability)`, so a member who lost a role stops at that step. A repeat finds the
 * version already released, or the candidate and approval it left, and makes nothing twice.
 */
export async function releaseTestDeferred(
  ctx: ServiceContext,
  as: (capability: TemplateCapability) => DeferredMemberAuthority,
  templateId: string,
  orgId: string,
  version: string,
): Promise<{ releaseId: string; generation: number }> {
  const db = ctx.env.DB;
  const scope = { orgId, mode: 'test', provider: 'apple' } as const;
  const template = await getTemplate(db, templateId);
  if (!template || template.orgId !== orgId)
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  writable(template, scope);
  const head = await getActiveRelease(db, { templateId, ...scope });
  if (head?.version === version) return { releaseId: head.id, generation: head.generation };
  const { id, candidateHash } = await createCandidateAs(ctx, as('templates:author'), templateId, {
    ...scope,
    version,
  });
  const candidate = await getCandidate(db, id);
  if (!candidate)
    throw new ConflictError(
      'The template release changed. Reload and retry.',
      'TEMPLATE_RELEASE_CONFLICT',
    );
  const { userId } = as('templates:review');
  const approved = (await listApprovals(db, id)).find(
    (a) => a.kind === 'test' && a.reviewerId === userId && approvalMatches(a, candidate),
  );
  const approvalId =
    approved?.id ??
    (
      await approveCandidateAs(ctx, as('templates:review'), templateId, id, {
        ...scope,
        candidateHash,
        alone: true,
      })
    ).id;
  const released = await publishReleaseAs(
    ctx,
    as('templates:publish'),
    template.status,
    templateId,
    {
      ...scope,
      candidateId: id,
      approvalId,
      candidateHash,
      expectedGeneration: head?.generation ?? 0,
    },
  );
  return { releaseId: released.id, generation: released.generation };
}
