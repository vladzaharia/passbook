import type { AssistantTemplateHistory } from '../../../shared/contracts/assistant.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getTemplate } from '../templates/repo.ts';
import { principalTag } from './owner.ts';
import { appliedRuns, newestVersion } from './repo-history.ts';

/**
 * `GET /assistant/templates/{id}/history`: per template version an assistant run saved, with the run, its
 * credits and its prompt for the caller's own runs (the prompt is null once the thread text is purged).
 * Another member's run shows its run id and credits only to a caller who manages the org (`seeAll`),
 * and its prompt never. A key's run is the key's own, not its creator's session's. A head moved back onto
 * an older version is marked `restored`.
 */
export async function templateHistory(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  templateId: string,
  seeAll: boolean,
): Promise<AssistantTemplateHistory> {
  const template = await getTemplate(ctx.env.DB, templateId);
  if (!template || template.orgId !== orgId || template.status === 'deleted')
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  const head = template.headVersion;
  const moved = head !== null && head !== (await newestVersion(ctx.env.DB, templateId));
  const versions: AssistantTemplateHistory['versions'] = (
    await appliedRuns(ctx.env.DB, orgId, templateId)
  ).map((r) => {
    const own = principalTag(r.principal, r.created_by) === `user:${userId}`;
    return {
      version: r.version,
      runId: own || seeAll ? r.run_id : null,
      prompt: own ? r.prompt : null,
      credits: own || seeAll ? r.credits : null,
      restored: moved && r.version === head,
      appliedAt: r.ended_at,
    };
  });
  if (moved && !versions.some((v) => v.version === head))
    versions.push({
      version: head,
      runId: null,
      prompt: null,
      credits: null,
      restored: true,
      appliedAt: null,
    });
  return { headVersion: head, versions };
}
