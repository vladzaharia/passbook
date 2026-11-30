import type { ApplyRunResponse } from '../../../shared/contracts/assistant.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { capabilityState, verifiedScopes } from '../../platform/auth-capability.ts';
import { AppError, ConflictError, NotFoundError } from '../../platform/errors.ts';
import { AiProposalStaleError } from '../../platform/errors-ai.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { applyTemplateOps } from '../templates/ops-service.ts';
import { getTemplate } from '../templates/repo.ts';
import { ownerOf } from './owner.ts';
import { loadOwnRun, proposalOf } from './service-run.ts';

/** A copy of the key that also reads templates, carrying the scope and capability tags of the original. */
function withReadScope(auth: AuthContext): AuthContext {
  if (auth.kind !== 'api_key' || auth.scopes.includes('templates:read')) return auth;
  const copy = { ...auth, scopes: [...auth.scopes, 'templates:read' as const] };
  const scope = verifiedScopes.get(auth);
  if (scope) verifiedScopes.set(copy, scope);
  const state = capabilityState.get(auth);
  if (state) capabilityState.set(copy, state);
  return copy;
}

/**
 * `POST /assistant/runs/{id}/apply`: saves a modify proposal through the ops route as the caller, a member or the key
 * that started the run (a version only: never a release or a pass). Their template rights are checked now, and the template must still be at the proposal's base.
 */
export async function applyProposal(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  id: string,
): Promise<ApplyRunResponse> {
  const owner = await ownerOf(ctx, auth, orgId, 'templates:author');
  const row = await loadOwnRun(ctx, orgId, owner, id);
  const proposal = proposalOf(row);
  if (!proposal) throw new ConflictError('This run has no proposal to apply.', 'AI_NO_PROPOSAL');
  const template = await getTemplate(ctx.env.DB, proposal.templateId);
  if (!template || template.orgId !== orgId)
    throw new NotFoundError('Template not found.', 'TEMPLATE_NOT_FOUND');
  if (template.headVersion !== proposal.baseVersion) throw new AiProposalStaleError();
  // A key proven to hold templates:write may read the template it edits; the ops route asks for read first.
  const editor = withReadScope(auth);
  try {
    const saved = await applyTemplateOps(
      ctx,
      editor,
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
