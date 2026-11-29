import type { ApplyRunResponse } from '../../../shared/contracts/assistant.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { AppError, ConflictError, NotFoundError } from '../../platform/errors.ts';
import { AiProposalStaleError } from '../../platform/errors-ai.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { applyTemplateOps } from '../templates/ops-service.ts';
import { getTemplate } from '../templates/repo.ts';
import { loadOwnRun, proposalOf } from './service-run.ts';

/**
 * `POST /assistant/runs/{id}/apply`: saves a modify proposal through the ops route as the caller. The
 * caller's own template rights are checked now, and the template must still be at the proposal's base.
 */
export async function applyProposal(
  ctx: ServiceContext,
  auth: Extract<AuthContext, { kind: 'session' }>,
  orgId: string,
  id: string,
): Promise<ApplyRunResponse> {
  const row = await loadOwnRun(ctx, orgId, auth.userId, id);
  const proposal = proposalOf(row);
  if (!proposal) throw new ConflictError('This run has no proposal to apply.', 'AI_NO_PROPOSAL');
  await tenantAuthorityOf(ctx, auth, orgId, 'templates:author');
  const template = await getTemplate(ctx.env.DB, proposal.templateId);
  if (!template || template.orgId !== orgId)
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  if (template.headVersion !== proposal.baseVersion) throw new AiProposalStaleError();
  try {
    const saved = await applyTemplateOps(
      ctx,
      auth,
      proposal.templateId,
      { baseVersion: proposal.baseVersion, ops: proposal.ops },
      false,
    );
    return { templateId: proposal.templateId, version: saved.version ?? proposal.baseVersion };
  } catch (error) {
    // A save that lost a race with another editor is the same stale proposal.
    if (error instanceof AppError && error.code === 'TEMPLATE_VERSION_CONFLICT')
      throw new AiProposalStaleError();
    throw error;
  }
}
