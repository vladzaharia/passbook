import type { AssistantTemplateHistory } from '../../../shared/contracts/assistant.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getTemplate } from '../templates/repo.ts';
import { appliedRuns, newestVersion } from './repo-history.ts';

/**
 * `GET /assistant/templates/{id}/history`: per template version an assistant run saved, the run, its
 * credits and, for the caller's own runs, its prompt (null once the thread text is purged; another
 * member's prompt is not shown). A head moved back onto an older version is marked `restored`.
 */
export async function templateHistory(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  templateId: string,
): Promise<AssistantTemplateHistory> {
  const template = await getTemplate(ctx.env.DB, templateId);
  if (!template || template.orgId !== orgId || template.status === 'deleted')
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  const head = template.headVersion;
  const moved = head !== null && head !== (await newestVersion(ctx.env.DB, templateId));
  const versions: AssistantTemplateHistory['versions'] = (
    await appliedRuns(ctx.env.DB, orgId, templateId)
  ).map((r) => ({
    version: r.version,
    runId: r.run_id,
    prompt: r.created_by === userId ? r.prompt : null,
    credits: r.credits,
    restored: moved && r.version === head,
    appliedAt: r.ended_at,
  }));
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
